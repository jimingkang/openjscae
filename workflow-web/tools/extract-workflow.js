const fs = require('fs')
const path = require('path')
const JSZip = require('jszip')

const workbookPath = path.resolve(__dirname, '../../Draft - WI-ME-36 NeoVolta 60KW Work Instruction-A0.xlsx')
const outputPath = path.resolve(__dirname, '../workflow-data.js')
const assetDir = path.resolve(__dirname, '../assets')

const metadataNoise = new Set([
  'General Standard 4',
  'Yang Peng',
  'Work Instruction',
  'WI Number',
  'Product control requirements',
  'Actions',
  'Action description',
  'Responsible',
  'Operator',
  'Release for the next process',
  'Part No/Part Name',
  'Step',
  'Offline Packaging',
  'Internal Cleaning of the Unit'
])

function attr (source, name) {
  const match = source.match(new RegExp(`${name}="([^"]*)"`))
  return match && match[1]
}

function decode (value) {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function clean (value) {
  return String(value || '')
    .replace(/±/g, '+/-')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/Ω/g, 'Ohm')
    .replace(/√|✔/g, 'check')
    .replace(/³/g, '^3')
    .replace(/·/g, '.')
    .replace(/’/g, "'")
    .replace(/：/g, ':')
    .replace(/【/g, '[')
    .replace(/】/g, ']')
    .replace(/①/g, '1.')
    .replace(/②/g, '2.')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim()
}

function excelDate (value) {
  const serial = Number(value)
  if (!Number.isFinite(serial)) return clean(value)
  const date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000)
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : clean(value)
}

function splitList (value) {
  const cleaned = clean(value)
  if (!cleaned || metadataNoise.has(cleaned)) return []
  return cleaned
    .split(/[,，、;；]\s*/)
    .map(item => item.trim())
    .filter(Boolean)
}

function isUsefulText (value) {
  const cleaned = clean(value)
  return Boolean(cleaned && !/^\d+$/.test(cleaned) && !metadataNoise.has(cleaned))
}

function familyLabel (family) {
  return {
    PA: 'Pre-Assembly',
    OP: 'Main Operation',
    FW: 'Flame Welding',
    GRD: 'Grinding',
    HT: 'Hydrogen Test',
    STD: 'Standard'
  }[family] || family
}

function relationshipsById (xml) {
  const map = {}
  for (const match of xml.matchAll(/<Relationship[^>]+>/g)) {
    const tag = match[0]
    map[attr(tag, 'Id')] = attr(tag, 'Target')
  }
  return map
}

function resolvePackagePath (baseDir, target) {
  const parts = `${baseDir}/${target}`.split('/')
  const resolved = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') resolved.pop()
    else resolved.push(part)
  }
  return resolved.join('/')
}

async function imagesForSheet (zip, sheetIndex, sheetName, code, stepRows) {
  const sheetRelsPath = `xl/worksheets/_rels/sheet${sheetIndex}.xml.rels`
  const sheetRelsFile = zip.file(sheetRelsPath)
  if (!sheetRelsFile) return []

  const sheetRelationships = relationshipsById(await sheetRelsFile.async('string'))
  const drawingTarget = Object.values(sheetRelationships).find(target => /drawings\/drawing\d+\.xml$/.test(target || ''))
  if (!drawingTarget) return []

  const drawingPath = resolvePackagePath('xl/worksheets', drawingTarget)
  const drawingFile = zip.file(drawingPath)
  if (!drawingFile) return []

  const drawingRelsPath = drawingPath.replace('xl/drawings/', 'xl/drawings/_rels/') + '.rels'
  const drawingRelsFile = zip.file(drawingRelsPath)
  if (!drawingRelsFile) return []

  const drawingXml = await drawingFile.async('string')
  const drawingRelationships = relationshipsById(await drawingRelsFile.async('string'))
  const images = []

  for (const match of drawingXml.matchAll(/<xdr:(?:twoCellAnchor|oneCellAnchor)[\s\S]*?<\/xdr:(?:twoCellAnchor|oneCellAnchor)>/g)) {
    const block = match[0]
    if (!block.includes('<xdr:pic>')) continue

    const rowMatch = block.match(/<xdr:from>[\s\S]*?<xdr:row>(\d+)<\/xdr:row>/)
    const embedMatch = block.match(/r:embed="([^"]+)"/)
    if (!rowMatch || !embedMatch) continue

    const sheetRow = Number(rowMatch[1]) + 1
    if (sheetRow < 7 || sheetRow > 16) continue

    const imageTarget = drawingRelationships[embedMatch[1]]
    if (!imageTarget) continue

    const imagePath = resolvePackagePath('xl/drawings', imageTarget)
    const imageFile = zip.file(imagePath)
    if (!imageFile) continue

    const nearestStepRow = stepRows
      .filter(row => row <= sheetRow)
      .sort((a, b) => b - a)[0] || stepRows[0]
    if (!nearestStepRow) continue

    const extension = path.extname(imagePath) || '.png'
    const sourceName = path.basename(imagePath, extension)
    const outputName = `${code.replace(/[^A-Za-z0-9-]/g, '-')}-${sourceName}${extension}`
    const outputFile = path.join(assetDir, outputName)

    if (!fs.existsSync(outputFile)) {
      fs.writeFileSync(outputFile, await imageFile.async('nodebuffer'))
    }

    images.push({
      row: nearestStepRow,
      src: `assets/${outputName}`,
      alt: `${sheetName} ${code} step image`
    })
  }

  return images
}

async function main () {
  const zip = await JSZip.loadAsync(fs.readFileSync(workbookPath))
  const workbook = await zip.file('xl/workbook.xml').async('string')
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string')
  const sharedStringsXml = await zip.file('xl/sharedStrings.xml').async('string')
  const sharedStrings = [...sharedStringsXml.matchAll(/<si[\s\S]*?<\/si>/g)]
    .map(match => clean(decode([...match[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(item => item[1]).join(''))))

  const relationshipMap = relationshipsById(rels)
  fs.mkdirSync(assetDir, { recursive: true })

  const sheets = [...workbook.matchAll(/<sheet [^>]+>/g)].map(match => {
    const tag = match[0]
    return {
      name: decode(attr(tag, 'name')),
      state: attr(tag, 'state') || 'visible',
      rid: attr(tag, 'r:id')
    }
  })

  const workflow = []

  for (const [sheetIndex, sheet] of sheets.entries()) {
    const target = relationshipMap[sheet.rid]
    if (!target) continue

    const sheetPath = `xl/${target.replace(/^\//, '').replace(/^xl\//, '')}`
    const xml = await zip.file(sheetPath).async('string')
    const cells = {}

    for (const match of xml.matchAll(/<c\s+([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attributes = match[1]
      const body = match[2]
      const ref = attr(attributes, 'r')
      const type = attr(attributes, 't')
      let value = ''

      if (type === 's') {
        const valueMatch = body.match(/<v>(.*?)<\/v>/)
        if (valueMatch) value = sharedStrings[Number(valueMatch[1])] || ''
      } else if (type === 'inlineStr') {
        value = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(item => item[1]).join('')
      } else {
        const valueMatch = body.match(/<v>(.*?)<\/v>/)
        if (valueMatch) value = valueMatch[1]
      }

      cells[ref] = { type, value: clean(decode(value)) }
    }

    const raw = ref => (cells[ref] && cells[ref].value) || ''
    const text = ref => {
      const cell = cells[ref]
      if (!cell) return ''
      if (cell.type === 's' || cell.type === 'inlineStr') return cell.value
      if (/^\d+$/.test(cell.value) && sharedStrings[Number(cell.value)]) return sharedStrings[Number(cell.value)]
      return cell.value
    }

    const code = text('E3')
    const name = text('E4')
    if (!code || sheet.name === 'Rev History' || code === 'General' || sheet.state === 'hidden') continue

    const steps = []
    for (let row = 7; row <= 14; row++) {
      const action = raw(`I${row}`)
      if (!isUsefulText(action)) continue
      const keyPoint = text(`J${row}`)
      const consequence = text(`L${row}`)
      steps.push({
        no: steps.length + 1,
        row,
        action,
        keyPoint: isUsefulText(keyPoint) ? keyPoint : '',
        consequence: isUsefulText(consequence) ? consequence : '',
        images: []
      })
    }

    const sheetImages = await imagesForSheet(zip, sheetIndex + 1, sheet.name.trim(), code, steps.map(step => step.row))
    for (const image of sheetImages) {
      const step = steps.find(item => item.row === image.row)
      if (step) step.images.push({ src: image.src, alt: image.alt })
    }

    const controls = []
    for (let row = 15; row <= 18; row++) {
      const requirement = text(`I${row}`)
      const action = text(`J${row}`)
      const responsible = text(`L${row}`)
      if (isUsefulText(requirement)) {
        controls.push({
          requirement,
          action: isUsefulText(action) ? action : '',
          responsible: isUsefulText(responsible) ? responsible : ''
        })
      }
    }

    const match = code.match(/^([A-Z]+)(\d+)/)
    const family = match ? match[1] : 'STD'
    const station = match ? match[2] : '000'

    workflow.push({
      tab: sheet.name.trim(),
      wi: text('I1'),
      code,
      name,
      date: excelDate(raw('I4')),
      version: text('I2'),
      family,
      familyLabel: familyLabel(family),
      station,
      ppe: splitList(text('B5')),
      tools: splitList(text('I5')),
      materials: splitList(text('B6')),
      steps: steps.map(({ row, ...step }) => step),
      controls
    })
  }

  const generated = `window.WORKFLOW_DATA = ${JSON.stringify(workflow, null, 2)}\n`
  fs.writeFileSync(outputPath, generated)
  console.log(`Generated ${workflow.length} workflow tabs at ${outputPath}`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
