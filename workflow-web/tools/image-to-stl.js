const fs = require('fs')
const path = require('path')
const { PNG } = require('pngjs')

function usage () {
  console.log(`Usage:
  node workflow-web/tools/image-to-stl.js <input.png> [output.stl] [options]

Options:
  --width <mm>       Model width in millimeters. Default: 160
  --relief <mm>      Maximum image relief height. Default: 8
  --base <mm>        Flat base thickness. Default: 2
  --samples <count>  Maximum grid cells on the long image side. Default: 180
  --invert           Make dark pixels taller instead of light pixels.
`)
}

function parseArgs (argv) {
  const options = {
    width: 160,
    relief: 8,
    base: 2,
    samples: 180,
    invert: false
  }

  const positional = []
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--invert') {
      options.invert = true
    } else if (arg.startsWith('--')) {
      const key = arg.slice(2)
      const value = argv[++index]
      if (!value) throw new Error(`Missing value for ${arg}`)
      if (!['width', 'relief', 'base', 'samples'].includes(key)) throw new Error(`Unknown option ${arg}`)
      options[key] = Number(value)
      if (!Number.isFinite(options[key]) || options[key] <= 0) throw new Error(`${arg} must be a positive number`)
    } else {
      positional.push(arg)
    }
  }

  return {
    input: positional[0],
    output: positional[1],
    options
  }
}

function normal (a, b, c) {
  const ux = b[0] - a[0]
  const uy = b[1] - a[1]
  const uz = b[2] - a[2]
  const vx = c[0] - a[0]
  const vy = c[1] - a[1]
  const vz = c[2] - a[2]
  const nx = uy * vz - uz * vy
  const ny = uz * vx - ux * vz
  const nz = ux * vy - uy * vx
  const length = Math.hypot(nx, ny, nz) || 1
  return [nx / length, ny / length, nz / length]
}

function vertexLine (point) {
  return `      vertex ${point.map(value => Number(value).toFixed(5)).join(' ')}`
}

function facet (a, b, c) {
  const n = normal(a, b, c)
  return [
    `  facet normal ${n.map(value => Number(value).toFixed(6)).join(' ')}`,
    '    outer loop',
    vertexLine(a),
    vertexLine(b),
    vertexLine(c),
    '    endloop',
    '  endfacet'
  ].join('\n')
}

function pixelHeight (png, x, y, options) {
  const index = (y * png.width + x) * 4
  const r = png.data[index]
  const g = png.data[index + 1]
  const b = png.data[index + 2]
  const alpha = png.data[index + 3] / 255
  const luminance = ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * alpha
  const value = options.invert ? 1 - luminance : luminance
  return options.base + value * options.relief
}

function imageToStl (png, options) {
  const aspect = png.height / png.width
  const modelWidth = options.width
  const modelHeight = modelWidth * aspect
  const longSide = Math.max(png.width, png.height)
  const scale = Math.min(1, options.samples / longSide)
  const cellsX = Math.max(2, Math.round(png.width * scale))
  const cellsY = Math.max(2, Math.round(png.height * scale))
  const dx = modelWidth / cellsX
  const dy = modelHeight / cellsY
  const facets = []
  const z = []

  for (let y = 0; y <= cellsY; y++) {
    z[y] = []
    for (let x = 0; x <= cellsX; x++) {
      const sourceX = Math.min(png.width - 1, Math.round((x / cellsX) * (png.width - 1)))
      const sourceY = Math.min(png.height - 1, Math.round((y / cellsY) * (png.height - 1)))
      z[y][x] = pixelHeight(png, sourceX, sourceY, options)
    }
  }

  const top = (x, y) => [x * dx, modelHeight - y * dy, z[y][x]]
  const bottom = (x, y) => [x * dx, modelHeight - y * dy, 0]

  for (let y = 0; y < cellsY; y++) {
    for (let x = 0; x < cellsX; x++) {
      const p00 = top(x, y)
      const p10 = top(x + 1, y)
      const p01 = top(x, y + 1)
      const p11 = top(x + 1, y + 1)
      facets.push(facet(p00, p01, p10))
      facets.push(facet(p10, p01, p11))
    }
  }

  const b00 = [0, modelHeight, 0]
  const b10 = [modelWidth, modelHeight, 0]
  const b01 = [0, 0, 0]
  const b11 = [modelWidth, 0, 0]
  facets.push(facet(b00, b10, b01))
  facets.push(facet(b10, b11, b01))

  for (let x = 0; x < cellsX; x++) {
    facets.push(facet(bottom(x, 0), top(x, 0), bottom(x + 1, 0)))
    facets.push(facet(bottom(x + 1, 0), top(x, 0), top(x + 1, 0)))
    facets.push(facet(bottom(x, cellsY), bottom(x + 1, cellsY), top(x, cellsY)))
    facets.push(facet(bottom(x + 1, cellsY), top(x + 1, cellsY), top(x, cellsY)))
  }

  for (let y = 0; y < cellsY; y++) {
    facets.push(facet(bottom(0, y), bottom(0, y + 1), top(0, y)))
    facets.push(facet(bottom(0, y + 1), top(0, y + 1), top(0, y)))
    facets.push(facet(bottom(cellsX, y), top(cellsX, y), bottom(cellsX, y + 1)))
    facets.push(facet(bottom(cellsX, y + 1), top(cellsX, y), top(cellsX, y + 1)))
  }

  return {
    stl: `solid image_relief\n${facets.join('\n')}\nendsolid image_relief\n`,
    cellsX,
    cellsY,
    triangles: facets.length,
    modelWidth,
    modelHeight
  }
}

function main () {
  const { input, output, options } = parseArgs(process.argv.slice(2))
  if (options.help || !input) {
    usage()
    process.exit(options.help ? 0 : 1)
  }

  if (path.extname(input).toLowerCase() !== '.png') {
    throw new Error('Only PNG input is supported. Use one of the extracted workflow-web/assets/*.png images.')
  }

  const inputPath = path.resolve(input)
  const outputPath = path.resolve(output || inputPath.replace(/\.png$/i, '.stl'))
  const png = PNG.sync.read(fs.readFileSync(inputPath))
  const result = imageToStl(png, options)

  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, result.stl)

  console.log(`Wrote ${outputPath}`)
  console.log(`Grid: ${result.cellsX} x ${result.cellsY}`)
  console.log(`Triangles: ${result.triangles}`)
  console.log(`Size: ${result.modelWidth.toFixed(2)}mm x ${result.modelHeight.toFixed(2)}mm`)
}

main()
