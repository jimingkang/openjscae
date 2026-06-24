/**
 * Simple OpenSCAD serializer - converts JSCAD geometries to OpenSCAD code
 * This generates pseudo-OpenSCAD from geometry operations for visualization
 */

const getGeometryType = (geometry) => {
  if (!geometry) return 'unknown'
  if (geometry.type) return geometry.type
  if (Array.isArray(geometry)) return 'array'
  return typeof geometry
}

const analyzeSolid = (solid, index) => {
  if (!solid) return `// solid_${index}: empty`
  
  // Extract useful properties
  const props = []
  
  // Check for 3D solids (CAG - 2D or CSG - 3D)
  if (solid.polygons) {
    const polyCount = solid.polygons.length
    props.push(`polygons: ${polyCount}`)
    
    // Analyze polygon types
    const hasZ = solid.polygons.some(p => {
      if (p.vertices && p.vertices[0]) {
        return p.vertices[0].length > 2
      }
      return false
    })
    if (hasZ) {
      props.push('3D')
    }
  }
  
  // Check for 2D geometry
  if (solid.sides) {
    props.push(`sides: ${solid.sides.length}`)
    props.push('2D')
  }
  
  // Check for specific geometry types
  if (solid.isCag === true || (solid.type && solid.type.includes('cag'))) {
    props.push('CAG (2D)')
  } else if (solid.isCsg === true || (solid.type && solid.type.includes('csg'))) {
    props.push('CSG (3D)')
  }
  
  // Get bounding box if available
  if (solid.getBounds) {
    try {
      const bounds = solid.getBounds()
      if (bounds && bounds.length === 2) {
        props.push(`bounds: [${bounds[0].join(',')}] to [${bounds[1].join(',')}]`)
      }
    } catch (e) {
      // ignore bounds errors
    }
  }
  
  return `// solid_${index}: ${props.join(', ')}`
}

const serializeGeometry = (geometry, indent = 0) => {
  const spaces = ' '.repeat(indent)
  const lines = []

  if (!geometry) {
    return `${spaces}// empty geometry`
  }

  // Handle arrays of geometries
  if (Array.isArray(geometry)) {
    geometry.forEach((geom, index) => {
      if (geom) {
        lines.push(analyzeSolid(geom, index))
      }
    })
    return lines.join('\n')
  }

  // Single geometry
  return analyzeSolid(geometry, 0)
}

/**
 * Generate OpenSCAD code from JSCAD solids
 * @param {Array} solids - Array of JSCAD solid objects (CAG or CSG)
 * @returns {String} OpenSCAD code string
 */
const generateScadCodeFromSolids = (solids) => {
  let scadCode = '// Generated OpenSCAD code from JSCAD\n'
  scadCode += '// This preview shows the geometry structure\n\n'

  if (!solids || solids.length === 0) {
    scadCode += '// No geometries generated yet\n'
    return scadCode
  }

  const validSolids = solids.filter(s => s && typeof s === 'object')
  
  if (validSolids.length === 0) {
    scadCode += '// No valid geometries generated\n'
    return scadCode
  }

  scadCode += `// Total geometries: ${validSolids.length}\n\n`

  validSolids.forEach((solid, index) => {
    scadCode += analyzeSolid(solid, index) + '\n'
  })

  // Generate representative OpenSCAD operations
  scadCode += '\n// Suggested OpenSCAD operations:\n'
  
  const has2D = validSolids.some(s => s.sides || s.isCag === true)
  const has3D = validSolids.some(s => s.polygons && !s.sides && s.isCsg !== false)
  
  if (has2D && has3D) {
    scadCode += '// union() {\n'
    scadCode += '//   translate([0, 0, 0]) cube([10, 10, 10]);\n'
    scadCode += '//   translate([15, 0, 0]) cube([10, 10, 10]);\n'
    scadCode += '// }\n'
  } else if (has3D) {
    scadCode += '// cube([10, 10, 10]);\n'
  } else if (has2D) {
    scadCode += '// circle(r=5);\n'
  }

  return scadCode
}

/**
 * Generate OpenSCAD code from JSCAD design object
 * @param {Object} design - The JSCAD design object
 * @returns {String} OpenSCAD code string
 */
const generateScadCode = (design) => {
  if (!design) {
    return '// No design available\n'
  }

  const solids = design.geometry || design.solids || design.geometries || []
  return generateScadCodeFromSolids(solids)
}

/**
 * Extract operation names from geometry metadata if available
 */
const extractOperations = (design) => {
  const operations = []

  if (design && design.operations) {
    operations.push(...design.operations)
  }

  return operations
}

module.exports = {
  generateScadCode,
  generateScadCodeFromSolids,
  serializeGeometry,
  extractOperations,
  getGeometryType,
  analyzeSolid
}
