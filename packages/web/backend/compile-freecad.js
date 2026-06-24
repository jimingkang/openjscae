#!/usr/bin/env node
const fs = require('fs')
const path = require('path')
const { compileSourceToFreeCad } = require('./freecadCompiler')

const usage = () => {
  console.log('Usage: node backend/compile-freecad.js <input.js> [output.py]')
  process.exit(1)
}

const input = process.argv[2]
const output = process.argv[3]
if (!input) usage()

const source = fs.readFileSync(input, 'utf8')
const python = compileSourceToFreeCad(source, { filename: input })
const outputPath = output || input.replace(/\.[^.]+$/, '') + '.FreeCAD.py'
fs.writeFileSync(outputPath, python)
console.log(`Wrote ${path.resolve(outputPath)}`)
