const sendJson = (res, status, data) => {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type'
  })
  res.end(body)
}

const readJsonBody = (req, options) => new Promise((resolve, reject) => {
  const maxBodyBytes = options && options.maxBodyBytes ? options.maxBodyBytes : 2 * 1024 * 1024
  const chunks = []
  let size = 0
  req.on('data', (chunk) => {
    size += chunk.length
    if (size > maxBodyBytes) {
      reject(new Error('Request body too large'))
      req.destroy()
      return
    }
    chunks.push(chunk)
  })
  req.on('end', () => {
    try {
      const raw = Buffer.concat(chunks).toString('utf8')
      resolve(raw ? JSON.parse(raw) : {})
    } catch (error) {
      reject(new Error(`Invalid JSON body: ${error.message}`))
    }
  })
  req.on('error', reject)
})

const methodNotAllowed = (res, methods) => {
  res.writeHead(405, {
    allow: methods.join(', '),
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type'
  })
  res.end(JSON.stringify({ error: `Use ${methods.join(' or ')}` }))
}

module.exports = {
  methodNotAllowed,
  readJsonBody,
  sendJson
}
