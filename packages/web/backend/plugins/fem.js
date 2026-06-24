const childProcess = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { promisify } = require('util')

const { compileSourceToFreeCad } = require('../freecadCompiler')
const { compileFemAnnotatedSourceToScad, compileFemAnnotatedSourceToViewerSource } = require('../femAnnotationParser')
const { solveBeamAnnotatedSource } = require('../beamSolver')
const { solveBeamSimoAnnotatedSource } = require('../beamSimoSolver')
const { methodNotAllowed, readJsonBody, sendJson } = require('../lib/httpUtils')

const execFile = promisify(childProcess.execFile)
const oscad2FemPath = path.join(__dirname, '..', 'oscad2fem.py')
const vtkPreviewPath = path.join(__dirname, '..', 'vtkPreview.py')
const localFemPython = path.join(__dirname, '..', '.venv', 'bin', 'python')

const writeGeneratedScript = (python, filename) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openjscad-fem-'))
  const safeName = (filename || 'model').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/\.[^.]+$/, '')
  const scriptPath = path.join(dir, `${safeName}.FreeCAD.py`)
  fs.writeFileSync(scriptPath, python)
  return { dir, scriptPath }
}

const compilePayload = (payload) => {
  if (!payload.source) throw new Error('Missing source')
  return compileSourceToFreeCad(payload.source, {
    filename: payload.filename || 'browser-project.js',
    params: payload.params || {}
  })
}

const resolveFreeCadCommand = (payload) => payload.freecadCommand || process.env.FREECAD_CMD || process.env.FREECAD || 'freecadcmd'
const resolvePythonCommand = (payload) => {
  if (payload.pythonCommand) return payload.pythonCommand
  if (process.env.PYTHON_CMD) return process.env.PYTHON_CMD
  if (process.env.PYTHON) return process.env.PYTHON
  if (fs.existsSync(localFemPython)) return localFemPython
  return 'python3'
}

const getScadSource = (payload) => {
  const scad = payload.scad || payload.scadSource || payload.openscad
  if (scad) return scad

  if (!payload.source) throw new Error('Missing scad, scadSource, openscad, or source')
  if ((payload.filename || '').toLowerCase().endsWith('.scad')) return payload.source
  if (payload.source.includes('@fem:')) {
    return compileFemAnnotatedSourceToScad(payload.source, {
      filename: payload.filename || 'browser-project.js'
    })
  }

  throw new Error('oscad2fem.py requires OpenSCAD source or JSCAD source with // @fem: annotations')
}

const safeBaseName = (filename, fallback) => (filename || fallback)
  .replace(/[^A-Za-z0-9_.-]+/g, '_')
  .replace(/\.[^.]+$/, '')

const writeScadSource = (scad, filename, dir) => {
  const safeName = safeBaseName(filename, 'model.scad')
  const scadPath = path.join(dir, `${safeName}.scad`)
  fs.writeFileSync(scadPath, scad)
  return { safeName, scadPath }
}

const existingFile = (filePath) => fs.existsSync(filePath) ? filePath : undefined

const projectRelativeOutputDir = (payload, safeName) => {
  const requested = payload.outputDir || process.env.OSCAD2FEM_OUTPUT_DIR || path.join('fem_output', safeName)
  if (path.isAbsolute(requested)) return requested
  return path.resolve(process.cwd(), requested)
}

const createVtkPreview = async (command, resultsPath) => {
  if (!resultsPath) return undefined
  const result = await execFile(command, [vtkPreviewPath, resultsPath], {
    timeout: Number(process.env.VTK_PREVIEW_TIMEOUT_MS || 30000),
    maxBuffer: 5 * 1024 * 1024
  })
  return JSON.parse(result.stdout)
}

const runOscad2Fem = async (payload) => {
  if (payload.source && payload.source.includes('@fem: element beam-simo')) {
    const beamResult = await solveBeamSimoAnnotatedSource(payload.source, {
      filename: payload.filename || 'browser-project.js',
      pythonCommand: resolvePythonCommand(payload),
      timeoutMs: payload.timeoutMs
    })
    if (beamResult) return beamResult
  }

  if (payload.source && payload.source.includes('@fem: element beam')) {
    const beamResult = solveBeamAnnotatedSource(payload.source, {
      filename: payload.filename || 'browser-project.js'
    })
    if (beamResult) return beamResult
  }

  let scad
  try {
    scad = getScadSource(payload)
  } catch (error) {
    const viewerSource = payload.source
      ? compileFemAnnotatedSourceToViewerSource(payload.source, {
          filename: payload.filename || 'browser-project.js'
        })
      : undefined
    if (viewerSource) {
      return {
        solved: false,
        viewerSource,
        stdout: '',
        stderr: '',
        message: 'Beam preview shown in the OpenJSCAD viewer.'
      }
    }
    throw error
  }
  const safeName = safeBaseName(payload.filename, 'model.scad')
  const outputDir = projectRelativeOutputDir(payload, safeName)
  fs.mkdirSync(outputDir, { recursive: true })
  const written = writeScadSource(scad, payload.filename, outputDir)
  const command = resolvePythonCommand(payload)
  const timeout = Number(payload.timeoutMs || process.env.OSCAD2FEM_TIMEOUT_MS || process.env.FEM_SOLVE_TIMEOUT_MS || 120000)
  try {
    const result = await execFile(command, [oscad2FemPath, written.scadPath, outputDir], {
      cwd: outputDir,
      timeout,
      maxBuffer: 10 * 1024 * 1024
    })
    const resultsPath = existingFile(path.join(outputDir, 'results.vtk'))
    const response = {
      scad,
      scadPath: written.scadPath,
      workdir: outputDir,
      outputDir,
      relativeOutputDir: path.relative(process.cwd(), outputDir),
      meshPath: existingFile(path.join(outputDir, 'mesh.msh')),
      resultsPath,
      stlPath: existingFile(path.join(outputDir, 'geom.stl')),
      stdout: result.stdout,
      stderr: result.stderr
    }
    try {
      Object.assign(response, await createVtkPreview(command, resultsPath))
    } catch (error) {
      response.previewError = error.message
    }
    return response
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`Python command not found: ${command}. Set PYTHON_CMD=/path/to/python3.`)
    }
    const details = [error.message, error.stdout, error.stderr].filter(Boolean).join('\n')
    throw new Error(details)
  }
}

const runFreeCad = async (command, scriptPath, cwd) => {
  try {
    return await execFile(command, [scriptPath], {
      cwd,
      timeout: Number(process.env.FEM_SOLVE_TIMEOUT_MS || 120000),
      maxBuffer: 10 * 1024 * 1024
    })
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`FreeCAD command not found: ${command}. Set FREECAD_CMD=/path/to/freecadcmd.`)
    }
    throw error
  }
}

const femPlugin = () => {
  const routes = {
    'GET /plugins/fem': async (req, res) => {
      sendJson(res, 200, {
        name: 'fem',
        routes: [
          'POST /plugins/fem/compile/freecad',
          'POST /plugins/fem/save/freecad',
          'POST /plugins/fem/solve/freecad',
          'POST /plugins/fem/solve/openscad',
          'POST /plugins/fem/preview/vtk'
        ],
        modelExport: 'getFreeCadModel()',
        annotations: [
          '// @fem: fix x=min',
          '// @fem: load 1000 z=max',
          '// @fem: mesh 2'
        ],
        nodeSelectors: ['plane', 'box', 'cylinder'],
        oscad2fem: {
          route: 'POST /plugins/fem/solve/openscad',
          pythonCommand: process.env.PYTHON_CMD || process.env.PYTHON || 'python3',
          script: oscad2FemPath
        },
        freecadCommand: process.env.FREECAD_CMD || process.env.FREECAD || 'freecadcmd'
      })
    },

    'POST /plugins/fem/compile/freecad': async (req, res) => {
      const payload = await readJsonBody(req)
      const python = compilePayload(payload)
      sendJson(res, 200, { python })
    },

    'POST /plugins/fem/save/freecad': async (req, res) => {
      const payload = await readJsonBody(req)
      const python = compilePayload(payload)
      const written = writeGeneratedScript(python, payload.filename)
      sendJson(res, 200, { python, scriptPath: written.scriptPath, workdir: written.dir })
    },

    'POST /plugins/fem/solve/freecad': async (req, res) => {
      const payload = await readJsonBody(req)
      const python = compilePayload(payload)
      const written = writeGeneratedScript(python, payload.filename)
      const command = resolveFreeCadCommand(payload)
      const result = await runFreeCad(command, written.scriptPath, written.dir)
      sendJson(res, 200, {
        scriptPath: written.scriptPath,
        workdir: written.dir,
        stdout: result.stdout,
        stderr: result.stderr
      })
    },

    'POST /plugins/fem/solve/openscad': async (req, res) => {
      const payload = await readJsonBody(req)
      const result = await runOscad2Fem(payload)
      sendJson(res, 200, result)
    },

    'POST /plugins/fem/preview/vtk': async (req, res) => {
      const payload = await readJsonBody(req)
      if (!payload.resultsPath) throw new Error('Missing resultsPath')
      const command = resolvePythonCommand(payload)
      const result = await createVtkPreview(command, payload.resultsPath)
      sendJson(res, 200, result)
    }
  }

  const handle = async (req, res, pathname) => {
    const key = `${req.method} ${pathname}`
    const handler = routes[key]
    if (!handler) {
      const matchingPath = Object.keys(routes).filter((routeKey) => routeKey.endsWith(` ${pathname}`))
      if (matchingPath.length > 0) {
        methodNotAllowed(res, matchingPath.map((routeKey) => routeKey.split(' ')[0]))
        return true
      }
      return false
    }
    try {
      await handler(req, res)
    } catch (error) {
      sendJson(res, 400, { error: error.message })
    }
    return true
  }

  return {
    name: 'fem',
    handle
  }
}

module.exports = femPlugin
