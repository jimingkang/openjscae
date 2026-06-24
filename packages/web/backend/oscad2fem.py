#!/usr/bin/env python3
"""
oscad2fem.py: OpenSCAD → FEM Compiler (Production Fixed)
Dependencies: pip install gmsh meshio numpy scipy
Requires: openscad in PATH
"""
import subprocess, re, os, sys
import math
import numpy as np
import meshio
import gmsh
from scipy.sparse import lil_matrix
from scipy.sparse.linalg import spsolve


class FEMCompiler:
    def __init__(self, scad_path, output_dir="fem_output"):
        self.scad_path = scad_path
        self.out_dir = output_dir
        os.makedirs(output_dir, exist_ok=True)
        self.E = 210e9
        self.nu = 0.3
        self.load_val = 1000.0
        self.load_dir = "z"
        self.load_loc = "max"
        self.mesh_size = None
        self.fix_coords = []

    def parse(self):
        with open(self.scad_path) as f:
            content = f.read()
        for line in re.findall(r"//\s*@fem:\s*(.+)", content):
            parts = line.split()
            if parts[0] == "material":
                self.E = float(parts[1].split("=")[1])
                self.nu = float(parts[2].split("=")[1])
            elif parts[0] == "fix":
                coord, val = parts[1].split("=")
                self.fix_coords.append((coord, float(val)))
            elif parts[0] == "load":
                self.load_val = float(parts[1])
                self.load_dir = parts[2].split("=")[0]
                self.load_loc = parts[2].split("=")[1]
            elif parts[0] in ("mesh", "meshSize", "elementSize"):
                self.mesh_size = float(parts[1].split("=")[-1])
        return self

    def export_geometry(self):
        stl_path = os.path.join(self.out_dir, "geom.stl")
        subprocess.run(
            ["openscad", "-o", stl_path, self.scad_path],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        self.stl_path = stl_path
        return self

    def mesh_and_tag(self):
        gmsh.initialize()
        gmsh.option.setNumber("Mesh.ElementOrder", 1)
        gmsh.option.setNumber("Mesh.Algorithm", 6)
        gmsh.option.setNumber("Mesh.Algorithm3D", 4)
        if self.mesh_size:
            gmsh.option.setNumber("Mesh.CharacteristicLengthMin", self.mesh_size)
            gmsh.option.setNumber("Mesh.CharacteristicLengthMax", self.mesh_size)
        gmsh.model.add("oscad_fem")
        gmsh.merge(self.stl_path)
        if self.mesh_size:
            gmsh.model.mesh.setSize(gmsh.model.getEntities(0), self.mesh_size)
        gmsh.model.mesh.generate(2)

        surfaces = gmsh.model.getEntities(2)
        if not surfaces:
            raise RuntimeError("No surfaces found. Ensure model is watertight.")

        surf_tags = [s[1] for s in surfaces]
        surface_loop = gmsh.model.geo.addSurfaceLoop(surf_tags)
        gmsh.model.geo.addVolume([surface_loop])
        gmsh.model.geo.synchronize()
        if self.mesh_size:
            gmsh.model.mesh.setSize(gmsh.model.getEntities(0), self.mesh_size)
        gmsh.model.mesh.generate(3)
        self._refine_to_mesh_size()

        self._apply_bcs()
        gmsh.write(os.path.join(self.out_dir, "mesh.msh"))
        gmsh.finalize()
        return self

    def _refine_to_mesh_size(self):
        if not self.mesh_size:
            return
        _, node_coords, _ = gmsh.model.mesh.getNodes()
        node_coords = node_coords.reshape(-1, 3)
        if len(node_coords) < 2:
            return
        model_scale = max(np.ptp(node_coords, axis=0))
        if model_scale <= 0:
            return
        refinements = max(0, math.ceil(math.log(model_scale / self.mesh_size, 2)) - 1)
        refinements = min(refinements, int(os.environ.get("OSCAD2FEM_MAX_REFINEMENTS", "3")))
        for _ in range(refinements):
            gmsh.model.mesh.refine()

    def _apply_bcs(self):
        node_ids, node_coords, _ = gmsh.model.mesh.getNodes()
        node_coords = node_coords.reshape(-1, 3)
        model_scale = max(np.ptp(node_coords, axis=0)) if len(node_coords) > 1 else 1.0
        tol = 1e-3 * max(1.0, model_scale)

        fixed_nodes, loaded_nodes = set(), set()
        z_max, z_min = np.max(node_coords[:, 2]), np.min(node_coords[:, 2])

        for i, coord in enumerate(node_coords):
            x, y, z = coord
            for cname, val in self.fix_coords:
                target = x if cname == "x" else y if cname == "y" else z
                if abs(target - val) < tol:
                    fixed_nodes.add(i)
            load_coord = x if self.load_dir == "x" else y if self.load_dir == "y" else z
            load_min = np.min(node_coords[:, 0 if self.load_dir == "x" else 1 if self.load_dir == "y" else 2])
            load_max = np.max(node_coords[:, 0 if self.load_dir == "x" else 1 if self.load_dir == "y" else 2])
            if self.load_loc == "max" and abs(load_coord - load_max) < tol:
                loaded_nodes.add(i)
            elif self.load_loc == "min" and abs(load_coord - load_min) < tol:
                loaded_nodes.add(i)

        self.fixed_nodes = list(fixed_nodes)
        self.loaded_nodes = list(loaded_nodes)
        if not self.fixed_nodes:
            raise RuntimeError("No fixed nodes selected. Check @fem fix coordinates and mesh density.")
        if not self.loaded_nodes:
            raise RuntimeError("No loaded nodes selected. Check @fem load selector and mesh density.")
        print(f"Selected {len(self.fixed_nodes)} fixed nodes and {len(self.loaded_nodes)} loaded nodes")

    def solve(self):
        mesh = meshio.read(os.path.join(self.out_dir, "mesh.msh"))

        if "tetra" in mesh.cells_dict:
            tets = mesh.cells_dict["tetra"]
        elif "tetra10" in mesh.cells_dict:
            tets = mesh.cells_dict["tetra10"][:, :4]
        else:
            raise RuntimeError("No tetrahedral elements found in mesh")

        nodes = mesh.points
        n_nodes = len(nodes)
        dofs = n_nodes * 3

        lam = self.E * self.nu / ((1 + self.nu) * (1 - 2 * self.nu))
        mu = self.E / (2 * (1 + self.nu))
        C = np.array([
            [lam + 2 * mu, lam, lam, 0, 0, 0],
            [lam, lam + 2 * mu, lam, 0, 0, 0],
            [lam, lam, lam + 2 * mu, 0, 0, 0],
            [0, 0, 0, mu, 0, 0],
            [0, 0, 0, 0, mu, 0],
            [0, 0, 0, 0, 0, mu]
        ])

        K = lil_matrix((dofs, dofs))
        F = np.zeros(dofs)

        for tet in tets:
            tet = tet.astype(int)
            X = nodes[tet]
            J = (X[1:] - X[0]).T
            V = np.abs(np.linalg.det(J)) / 6.0
            if V < 1e-15: continue

            invJ = np.linalg.inv(J)
            dN_dx = np.append(-invJ[0, :].sum(), invJ[0, :])
            dN_dy = np.append(-invJ[1, :].sum(), invJ[1, :])
            dN_dz = np.append(-invJ[2, :].sum(), invJ[2, :])

            B = np.zeros((6, 12))
            for i in range(4):
                B[0, i * 3] = dN_dx[i];
                B[1, i * 3 + 1] = dN_dy[i];
                B[2, i * 3 + 2] = dN_dz[i]
                B[3, i * 3] = dN_dy[i];
                B[3, i * 3 + 1] = dN_dx[i]
                B[4, i * 3 + 1] = dN_dz[i];
                B[4, i * 3 + 2] = dN_dy[i]
                B[5, i * 3] = dN_dz[i];
                B[5, i * 3 + 2] = dN_dx[i]

            Ke = V * (B.T @ C @ B)
            for i in range(4):
                for j in range(4):
                    K[tet[i] * 3:(tet[i] + 1) * 3, tet[j] * 3:(tet[j] + 1) * 3] += Ke[
                        i * 3:(i + 1) * 3, j * 3:(j + 1) * 3]

        load_dof = 2 if self.load_dir == "z" else 1 if self.load_dir == "y" else 0
        nodal_load = self.load_val / len(self.loaded_nodes)
        for nid in self.loaded_nodes:
            dof = nid * 3 + load_dof
            F[dof] += nodal_load

        for nid in self.fixed_nodes:
            for a in range(3):
                dof = nid * 3 + a
                K[dof, dof] = 1e30
                F[dof] = 0

        disp = spsolve(K.tocsr(), F).reshape(-1, 3)
        mesh.point_data["displacement"] = disp
        meshio.write(os.path.join(self.out_dir, "results.vtk"), mesh)
        print(f"✅ Solved. Max displacement: {np.max(np.linalg.norm(disp, axis=1)):.6e} m")
        return disp


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python oscad2fem.py model.scad [output_dir]")
        sys.exit(1)
    output_dir = sys.argv[2] if len(sys.argv) > 2 else "fem_output"
    FEMCompiler(sys.argv[1], output_dir).parse().export_geometry().mesh_and_tag().solve()
