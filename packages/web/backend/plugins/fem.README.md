# FEM Backend Plugin

This plugin compiles an OpenJSCAD project into a FreeCAD Python script for FEM preprocessing.

The browser-rendered model still comes from `main()`. FEM compilation uses a separate export:

```js
module.exports = {
  main,
  getFreeCadModel: () => ({
    name: 'block_hole_fem',
    geometry: [
      { id: 'block', type: 'box', size: [40, 30, 8], center: [0, 0, 0] },
      { id: 'hole', type: 'cylinder', radius: 5, height: 30, center: [0, 0, -15], axis: [0, 0, 1] },
      { id: 'part', type: 'cut', base: 'block', tools: ['hole'] }
    ],
    result: 'part',
    mesh: { elementSize: 2 },
    fem: {
      fixed: [
        { name: 'fixed_left', selector: { type: 'plane', axis: 'x', value: -20, tolerance: 0.05 }, dof: ['x', 'y', 'z'] }
      ],
      forces: [
        { name: 'force_right', selector: { type: 'plane', axis: 'x', value: 20, tolerance: 0.05 }, vector: [1000, 0, 0] }
      ]
    }
  })
}
```

Alternatively, simple editor scripts can annotate supported primitive lines directly:

```js
const jscad = require('@jscad/modeling')
const { cube } = jscad.primitives

const main = () => {
  return [
    cube([10, 10, 10]) // @fem: fix x=0 // @fem: load 1000 z=max
  ]
}

module.exports = { main }
```

The web editor's `Compile FEM` button posts the current CodeMirror source to the backend and saves the returned `.FreeCAD.py` file.

Supported annotation directives:

```js
// @fem: fix x=min
// @fem: fix x=0
// @fem: load 1000 z=max
// @fem: mesh 2
// @fem: element beam
// @fem: element beam-simo
// @fem: section rectangular 1 1
// @fem: element shell
// @fem: shell thickness=1
```

`mesh` controls target element size. Smaller values generate more tetrahedra. For a `cube([10,10,10])`, typical counts are:

```text
// @fem: mesh 5  -> 6 tetra
// @fem: mesh 2  -> about 384 tetra
// @fem: mesh 1  -> about 3072 tetra
```

Refinement is capped by `OSCAD2FEM_MAX_REFINEMENTS` with a default of `3` to avoid accidental very large solves.

Supported annotated primitives are `cube`, `cuboid`, `roundedCuboid`, `cylinder`, and `roundedCylinder`.

Beam intent can be expressed and solved for simple axis-aligned beams with:

```js
beam([0, 0, 0], [10, 0, 0]) // @fem: element beam // @fem: section rectangular 1 1 // @fem: fix x=0 // @fem: load -1000 z=max
```

The current beam solver is a first-pass Euler-Bernoulli cantilever solver. It supports one axis-aligned two-node beam, rectangular section, one fixed end, and one point load. The result is mapped back into the OpenJSCAD viewer as a visually deformed segmented beam.

The Python Simo beam path can be selected with:

```js
beam([0, 0, 0], [10, 0, 0], [1, 1]) // @fem: element beam-simo // @fem: section rectangular 1 1 // @fem: fix x=0 // @fem: load -1000 z=max
```

`beam-simo` uses `backend/newqwen_simo.py` through the same `POST /plugins/fem/solve/openscad` route. It currently supports one axis-aligned cantilever beam with rectangular section and a transverse end load, returning `viewerSource`, displacement `stats`, and a status `message` for the browser viewer.

Plate/shell intent can be expressed with:

```js
cube([10, 1, 10]) // @fem: element shell // @fem: shell thickness=1
```

The OpenSCAD/Gmsh solid route supports solid tetrahedral elements. Beam annotations are handled by the lightweight beam solver before that route. Shell annotations are recognized and rejected with a clear error instead of being silently solved as solids. A FreeCAD shell compiler path is the correct place to implement shell elements.

## Routes

Start the backend:

```bash
cd packages/web
npm run compiler:freecad
```

List plugins:

```bash
curl http://localhost:8090/plugins
```

Compile to FreeCAD Python:

```bash
curl -X POST http://localhost:8090/plugins/fem/compile/freecad \
  -H 'content-type: application/json' \
  --data '{"source":"module.exports={getFreeCadModel:()=>({name:\"demo\",geometry:[{id:\"block\",type:\"box\",size:[1,1,1]}]})}"}'
```

Save generated FreeCAD Python to a temp directory:

```bash
curl -X POST http://localhost:8090/plugins/fem/save/freecad \
  -H 'content-type: application/json' \
  --data @payload.json
```

Run FreeCAD headlessly:

```bash
FREECAD_CMD=/path/to/freecadcmd npm run compiler:freecad
curl -X POST http://localhost:8090/plugins/fem/solve/freecad \
  -H 'content-type: application/json' \
  --data @payload.json
```

The generated FreeCAD script meshes first, then selects mesh nodes for `*NSET`, `*BOUNDARY`, and `*CLOAD` output.

Run OpenSCAD → Gmsh → SciPy FEM solve through `oscad2fem.py`:

```bash
PYTHON_CMD=/path/to/python3 npm run compiler:freecad
curl -X POST http://localhost:8090/plugins/fem/solve/openscad \
  -H 'content-type: application/json' \
  --data '{"filename":"block.scad","scad":"cube([10,10,10], center=true); // @fem: fix x=0 // @fem: load 1000 z=max"}'
```

The same route also accepts simple annotated JSCAD editor source and converts supported primitive lines to OpenSCAD before invoking `oscad2fem.py`:

```bash
curl -X POST http://localhost:8090/plugins/fem/solve/openscad \
  -H 'content-type: application/json' \
  --data '{"filename":"browser-project.js","source":"const { cube } = require(\"@jscad/modeling\").primitives\nmodule.exports = { main: () => cube([10,10,10]) } // @fem: fix x=0 // @fem: load 1000 z=max"}'
```

`oscad2fem.py` requires `openscad` in `PATH` and Python packages `gmsh`, `meshio`, `numpy`, and `scipy`. The route saves generated files under `fem_output/<filename>/` relative to the backend working directory by default. Override this with `outputDir` in the request body or `OSCAD2FEM_OUTPUT_DIR`.

The route returns `scadPath`, `workdir`, `outputDir`, `relativeOutputDir`, generated paths such as `meshPath`, `stlPath`, and `resultsPath`, plus `previewSvg`, `viewerSource`, and displacement `stats` for browser display when the solve succeeds. The web editor loads `viewerSource` back into the OpenJSCAD viewer so the right 3D view shows the deformed FEM surface colored by displacement.

Preview an existing VTK result:

```bash
curl -X POST http://localhost:8090/plugins/fem/preview/vtk \
  -H 'content-type: application/json' \
  --data '{"resultsPath":"/absolute/path/to/results.vtk"}'
```
