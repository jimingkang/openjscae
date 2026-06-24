#!/usr/bin/env node
const http = require('http')

const femPlugin = require('./plugins/fem')
const { readJsonBody, sendJson } = require('./lib/httpUtils')
const { compileSourceToFreeCad } = require('./freecadCompiler')

const port = Number(process.env.PORT || 8090)
const host = process.env.HOST || '127.0.0.1'
const plugins = [femPlugin()]

const handleLegacyFreeCadCompile = async (req, res) => {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Use POST /compile/freecad' })
    return true
  }
  try {
    const payload = await readJsonBody(req)
    if (!payload.source) throw new Error('Missing source')
    const python = compileSourceToFreeCad(payload.source, {
      filename: payload.filename || 'browser-project.js',
      params: payload.params || {}
    })
    sendJson(res, 200, { python })
  } catch (error) {
    sendJson(res, 400, { error: error.message })
  }
  return true
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    sendJson(res, 200, {})
    return
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const pathname = url.pathname

  if (req.method === 'GET' && pathname === '/plugins') {
    sendJson(res, 200, { plugins: plugins.map((plugin) => plugin.name) })
    return
  }

  if (pathname === '/compile/freecad') {
    await handleLegacyFreeCadCompile(req, res)
    return
  }

  for (const plugin of plugins) {
    if (await plugin.handle(req, res, pathname)) return
  }

  sendJson(res, 404, {
    error: 'Unknown endpoint',
    routes: [
      'GET /plugins',
      'GET /plugins/fem',
      'POST /plugins/fem/compile/freecad',
      'POST /plugins/fem/save/freecad',
      'POST /plugins/fem/solve/freecad',
      'POST /plugins/fem/solve/openscad'
    ]
  })
})

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE' || error.code === 'EPERM') {
    console.error(`Cannot start OpenJSCAD backend on http://${host}:${port}: ${error.message}`)
    console.error('Try another port, for example: PORT=8082 npm run compiler:freecad')
    console.error("Then set the browser backend URL: localStorage.setItem('jscad:femBackendUrl', 'http://localhost:8082')")
    process.exit(1)
  }
  throw error
})

server.listen(port, host, () => {
  console.log(`OpenJSCAD backend listening on http://${host}:${port}`)
  console.log(`Loaded plugins: ${plugins.map((plugin) => plugin.name).join(', ')}`)
})
