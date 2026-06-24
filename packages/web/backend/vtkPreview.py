#!/usr/bin/env python3
import json
import math
import sys

import meshio
import numpy as np


def edge_key(a, b):
    return tuple(sorted((int(a), int(b))))


def collect_edges(mesh):
    edges = set()
    for block in mesh.cells:
        data = block.data
        if block.type == 'tetra':
            pairs = ((0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3))
        elif block.type == 'triangle':
            pairs = ((0, 1), (1, 2), (2, 0))
        else:
            continue
        for cell in data:
            for a, b in pairs:
                edges.add(edge_key(cell[a], cell[b]))
    return sorted(edges)


def project(points):
    x = points[:, 0]
    y = points[:, 1]
    z = points[:, 2]
    return np.column_stack((x - 0.55 * y, z + 0.35 * y))


def fit(points2d, width, height, padding):
    mins = points2d.min(axis=0)
    maxs = points2d.max(axis=0)
    span = np.maximum(maxs - mins, 1.0e-12)
    scale = min((width - 2 * padding) / span[0], (height - 2 * padding) / span[1])
    fitted = np.empty_like(points2d)
    fitted[:, 0] = padding + (points2d[:, 0] - mins[0]) * scale
    fitted[:, 1] = height - padding - (points2d[:, 1] - mins[1]) * scale
    return fitted


def color(value, max_value):
    ratio = 0.0 if max_value <= 0 else max(0.0, min(1.0, value / max_value))
    r = int(40 + ratio * 215)
    g = int(120 - abs(ratio - 0.45) * 90)
    b = int(230 - ratio * 190)
    return f'rgb({r},{max(35, g)},{max(40, b)})'


def color_array(value, max_value):
    ratio = 0.0 if max_value <= 0 else max(0.0, min(1.0, value / max_value))
    r = (40 + ratio * 215) / 255
    g = max(35, 120 - abs(ratio - 0.45) * 90) / 255
    b = max(40, 230 - ratio * 190) / 255
    return [round(r, 4), round(g, 4), round(b, 4), 0.92]


def make_viewer_source(points, displacement, mesh, norms, scale, max_norm):
    deformed = points + displacement * scale
    triangles = []
    for block in mesh.cells:
        if block.type != 'triangle':
            continue
        for cell in block.data:
            indices = [int(item) for item in cell]
            value = float(np.mean(norms[indices])) if indices else 0.0
            triangles.append({
                'points': [[float(coord) for coord in deformed[index]] for index in indices],
                'color': color_array(value, max_norm)
            })

    triangles_json = json.dumps(triangles, separators=(',', ':'))
    return f"""// Generated FEM result view from results.vtk.
// Deformation is visually scaled by {scale:.6e}x; max displacement is {max_norm:.6e} m.
const {{ geom3 }} = require('@jscad/modeling').geometries
const {{ colorize }} = require('@jscad/modeling').colors

const triangles = {triangles_json}

const main = () => triangles.map((triangle) => (
  colorize(triangle.color, geom3.fromPoints([triangle.points]))
))

module.exports = {{ main }}
"""


def make_svg(vtk_path):
    mesh = meshio.read(vtk_path)
    points = np.asarray(mesh.points, dtype=float)
    displacement = mesh.point_data.get('displacement')
    if displacement is None:
        displacement = np.zeros_like(points)
    displacement = np.asarray(displacement, dtype=float)
    if displacement.shape[1] == 2:
        displacement = np.column_stack((displacement, np.zeros(len(displacement))))

    norms = np.linalg.norm(displacement, axis=1)
    max_norm = float(norms.max()) if len(norms) else 0.0
    model_span = float(np.max(np.ptp(points, axis=0))) if len(points) > 1 else 1.0
    scale = 0.0 if max_norm <= 0 else model_span * 0.18 / max_norm
    deformed = points + displacement * scale

    edges = collect_edges(mesh)
    width = 420
    height = 300
    padding = 28
    all_points = np.vstack((points, deformed))
    projected = fit(project(all_points), width, height, padding)
    base2d = projected[:len(points)]
    def2d = projected[len(points):]

    edge_lines = []
    for a, b in edges:
        edge_lines.append(
            f'<line x1="{base2d[a,0]:.2f}" y1="{base2d[a,1]:.2f}" x2="{base2d[b,0]:.2f}" y2="{base2d[b,1]:.2f}" stroke="#8ea0ad" stroke-width="1" stroke-dasharray="4 3" opacity="0.55" />'
        )
        c = color((norms[a] + norms[b]) * 0.5, max_norm)
        edge_lines.append(
            f'<line x1="{def2d[a,0]:.2f}" y1="{def2d[a,1]:.2f}" x2="{def2d[b,0]:.2f}" y2="{def2d[b,1]:.2f}" stroke="{c}" stroke-width="2.4" stroke-linecap="round" />'
        )

    node_circles = []
    for index, point in enumerate(def2d):
        node_circles.append(
            f'<circle cx="{point[0]:.2f}" cy="{point[1]:.2f}" r="3.2" fill="{color(norms[index], max_norm)}" stroke="#10212b" stroke-width="0.7" />'
        )

    cell_summary = ', '.join(f'{block.type}:{len(block.data)}' for block in mesh.cells)
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" role="img" aria-label="FEM displacement preview">
  <rect width="{width}" height="{height}" rx="14" fill="#f7fbfc" />
  <text x="18" y="24" font-family="monospace" font-size="13" fill="#1d313b">FEM results.vtk preview</text>
  <text x="18" y="44" font-family="monospace" font-size="11" fill="#48606b">deformed scale: {scale:.3e}x, max |u|: {max_norm:.6e} m</text>
  <g>{''.join(edge_lines)}</g>
  <g>{''.join(node_circles)}</g>
  <rect x="18" y="260" width="12" height="4" fill="#8ea0ad" opacity="0.55" />
  <text x="36" y="266" font-family="monospace" font-size="10" fill="#48606b">original mesh</text>
  <rect x="130" y="260" width="12" height="4" fill="#f04f3e" />
  <text x="148" y="266" font-family="monospace" font-size="10" fill="#48606b">deformed mesh</text>
</svg>'''
    return {
        'previewSvg': svg,
        'viewerSource': make_viewer_source(points, displacement, mesh, norms, scale, max_norm),
        'stats': {
            'points': int(len(points)),
            'cells': cell_summary,
            'surfaceTriangles': int(sum(len(block.data) for block in mesh.cells if block.type == 'triangle')),
            'minDisplacement': float(norms.min()) if len(norms) else 0.0,
            'maxDisplacement': max_norm,
            'deformationScale': float(scale)
        }
    }


if __name__ == '__main__':
    if len(sys.argv) != 2:
        print('Usage: vtkPreview.py results.vtk', file=sys.stderr)
        sys.exit(1)
    print(json.dumps(make_svg(sys.argv[1])))
