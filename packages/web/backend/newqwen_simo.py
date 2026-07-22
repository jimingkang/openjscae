import json
import sys

import numpy as np

# ==========================================================
# Lie algebra tools
# ==========================================================

def hat(w):
    wx, wy, wz = w
    return np.array([
        [0.0, -wz,  wy],
        [wz,  0.0, -wx],
        [-wy, wx,  0.0]
    ])

def exp_so3(w):
    theta = np.linalg.norm(w)
    W = hat(w)

    if theta < 1e-12:
        return np.eye(3) + W + 0.5 * W @ W

    A = np.sin(theta) / theta
    B = (1.0 - np.cos(theta)) / theta**2

    return np.eye(3) + A * W + B * (W @ W)

# ==========================================================
# Beam mesh
# ==========================================================

def create_beam(L=1.0, n_node=30):

    X = np.zeros((n_node, 3))
    X[:, 0] = np.linspace(0, L, n_node)

    return X

# ==========================================================
# Cantilever beam with end torque
# ==========================================================

def solve_cantilever_end_moment(
        X,
        E=210e9,
        I=8.33e-10,
        M=10.0):

    """
    Cantilever beam with end moment Mz

    curvature:
        kappa = M / EI

    rotation:
        theta(x) = Mx/EI

    deformation:
        y(x)=Mx^2/(2EI)
    """

    x = X[:, 0]

    EI = E * I

    theta = M * x / EI

    y = M * x**2 / (2.0 * EI)

    x_def = X.copy()
    x_def[:, 1] = y

    R_all = []

    for th in theta:

        # rotation around z-axis
        w = np.array([0.0, 0.0, th])

        R = exp_so3(w)

        R_all.append(R)

    return x_def, np.array(R_all), theta

# ==========================================================
# Plot
# ==========================================================

def plot_beam(X, x_def, R_all, theta):
    import matplotlib.pyplot as plt

    fig = plt.figure(figsize=(10, 6))
    ax = fig.add_subplot(111, projection='3d')

    # undeformed
    ax.plot(
        X[:, 0],
        X[:, 1],
        X[:, 2],
        '--',
        linewidth=2,
        label='undeformed'
    )

    # deformed
    ax.plot(
        x_def[:, 0],
        x_def[:, 1],
        x_def[:, 2],
        '-o',
        linewidth=2,
        label='deformed'
    )

    # plot local frames
    scale = 0.05

    step = max(1, len(X)//10)

    for i in range(0, len(X), step):

        p = x_def[i]
        R = R_all[i]

        ex = R[:, 0] * scale
        ey = R[:, 1] * scale
        ez = R[:, 2] * scale

        ax.quiver(
            p[0], p[1], p[2],
            ex[0], ex[1], ex[2]
        )

        ax.quiver(
            p[0], p[1], p[2],
            ey[0], ey[1], ey[2]
        )

        ax.quiver(
            p[0], p[1], p[2],
            ez[0], ez[1], ez[2]
        )

    ax.set_title("Geometrically Exact Beam with End Torque")

    ax.set_xlabel("X")
    ax.set_ylabel("Y")
    ax.set_zlabel("Z")

    ax.legend()

    ax.set_box_aspect([
        np.ptp(x_def[:, 0]),
        max(np.ptp(x_def[:, 1]), 1e-6),
        0.2
    ])

    plt.show()

def solve_cantilever_end_moment_exact(
        X,
        E=210e9,
        I=8.33e-10,
        M=200.0):

    s = X[:, 0]
    EI = E * I
    kappa = M / EI

    theta = kappa * s

    x_def = np.zeros_like(X)

    if abs(kappa) < 1e-12:
        x_def[:, 0] = s
        x_def[:, 1] = 0.0
    else:
        x_def[:, 0] = np.sin(kappa * s) / kappa
        x_def[:, 1] = (1.0 - np.cos(kappa * s)) / kappa

    R_all = []

    for th in theta:
        R = exp_so3(np.array([0.0, 0.0, th]))
        R_all.append(R)

    return x_def, np.array(R_all), theta


def integrate_end_force(L, n_node, q, m0):
    n_step = max(400, n_node * 20)
    ds = L / n_step
    sample_s = np.linspace(0.0, L, n_node)
    samples = []
    state = np.array([0.0, 0.0, 0.0, m0])
    next_sample = 0

    def deriv(y):
        th = y[2]
        return np.array([
            np.cos(th),
            np.sin(th),
            y[3],
            -q * np.cos(th)
        ])

    for step in range(n_step + 1):
        s = step * ds
        while next_sample < n_node and s >= sample_s[next_sample] - 1e-12:
            samples.append(state.copy())
            next_sample += 1

        if step == n_step:
            break

        k1 = deriv(state)
        k2 = deriv(state + 0.5 * ds * k1)
        k3 = deriv(state + 0.5 * ds * k2)
        k4 = deriv(state + ds * k3)
        state = state + ds * (k1 + 2.0 * k2 + 2.0 * k3 + k4) / 6.0

    return np.array(samples), state[3]


def solve_cantilever_end_force_exact(
        X,
        E=210e9,
        I=8.33e-10,
        P=10.0):
    """
    Planar geometrically nonlinear cantilever under a dead transverse tip force.

    State equations use arc length s:
        x' = cos(theta)
        y' = sin(theta)
        theta' = m
        m' = -(P / EI) cos(theta)

    Boundary conditions:
        theta(0) = 0
        m(L) = 0 at the free end
    """

    s = X[:, 0]
    L = float(s[-1]) if len(s) else 0.0
    n_node = len(X)
    q = float(P) / (float(E) * float(I))

    if abs(q) < 1e-14:
        x_def = X.copy()
        theta = np.zeros(n_node)
        return x_def, np.array([np.eye(3) for _ in range(n_node)]), theta

    sign = 1.0 if q >= 0 else -1.0
    q_abs = abs(q)

    def residual(m0):
        _, m_end = integrate_end_force(L, n_node, q_abs, m0)
        return m_end

    lo = 0.0
    r_lo = residual(lo)
    hi = max(q_abs * L * 2.0 + np.pi, 1.0e-9)
    r_hi = residual(hi)

    # Use the first positive root to stay on the fundamental fish-pole branch.
    previous_m = lo
    previous_r = r_lo
    bracket = None
    for m in np.linspace(hi / 400.0, hi, 400):
        r = residual(m)
        if previous_r * r <= 0:
            bracket = (previous_m, m, previous_r, r)
            break
        previous_m = m
        previous_r = r

    expand = 0
    while bracket is None and expand < 20:
        start = hi
        hi *= 2.0
        previous_m = start
        previous_r = r_hi
        r_hi = residual(hi)
        for m in np.linspace(start + (hi - start) / 400.0, hi, 400):
            r = residual(m)
            if previous_r * r <= 0:
                bracket = (previous_m, m, previous_r, r)
                break
            previous_m = m
            previous_r = r
        expand += 1

    if bracket is not None:
        lo, hi, r_lo, r_hi = bracket
        for _ in range(80):
            mid = 0.5 * (lo + hi)
            r_mid = residual(mid)
            if abs(r_mid) < 1e-12:
                lo = hi = mid
                break
            if r_lo * r_mid <= 0:
                hi = mid
                r_hi = r_mid
            else:
                lo = mid
                r_lo = r_mid
        m0 = 0.5 * (lo + hi)
    else:
        # Fallback for extreme loads where the simple bracket does not cross.
        m0 = q_abs * L
        for _ in range(30):
            r0 = residual(m0)
            h = max(1.0e-6, abs(m0) * 1.0e-5)
            dr = (residual(m0 + h) - r0) / h
            if abs(dr) < 1e-14:
                break
            m0 -= r0 / dr

    samples, _ = integrate_end_force(L, n_node, q_abs, m0)
    x_def = np.zeros_like(X)
    x_def[:, 0] = samples[:, 0]
    x_def[:, 1] = sign * samples[:, 1]
    theta = sign * samples[:, 2]

    R_all = []
    for th in theta:
        R_all.append(exp_so3(np.array([0.0, 0.0, th])))

    return x_def, np.array(R_all), theta


def solve_payload(payload):
    L = float(payload.get("length", 1.0))
    n_node = int(payload.get("nodes", payload.get("n_node", 40)))
    E = float(payload.get("E", payload.get("youngsModulus", 210e9)))
    I = float(payload.get("I", payload.get("inertia", 8.33e-10)))
    M = float(payload.get("M", payload.get("moment", 500.0)))
    P = float(payload.get("P", payload.get("force", 10.0)))
    load_axis = int(payload.get("loadAxis", 1))
    load_type = str(payload.get("loadType", "end-moment"))

    X = create_beam(L=L, n_node=n_node)
    if load_type == "end-force":
        x_arc, R_all, theta = solve_cantilever_end_force_exact(X, E=E, I=I, P=P)
    else:
        x_arc, R_all, theta = solve_cantilever_end_moment_exact(X, E=E, I=I, M=M)

    x_def = np.zeros_like(X)
    x_def[:, 0] = x_arc[:, 0]
    x_def[:, load_axis] = x_arc[:, 1]

    return {
        "points": x_def.tolist(),
        "theta": theta.tolist(),
        "stats": {
            "length": L,
            "nodes": n_node,
            "youngsModulus": E,
            "inertia": I,
            "moment": M,
            "force": P,
            "loadType": load_type,
            "maxDisplacement": float(np.max(np.abs(x_def[:, load_axis])) if len(x_def) else 0.0),
            "maxRotation": float(np.max(np.abs(theta)) if len(theta) else 0.0)
        }
    }
# ==========================================================
# Main
# ==========================================================

if __name__ == "__main__":
    if len(sys.argv) == 2 and sys.argv[1] != "--plot":
        print(json.dumps(solve_payload(json.loads(sys.argv[1]))))
        sys.exit(0)

    # mesh
    X = create_beam(
        L=1.0,
        n_node=40
    )

    # solve
    x_def, R_all, theta = solve_cantilever_end_moment_exact(
        X,
        E=210e9,
        I=8.33e-10,
        M=500.0
    )

    # plot
    plot_beam(
        X,
        x_def,
        R_all,
        theta
    )
