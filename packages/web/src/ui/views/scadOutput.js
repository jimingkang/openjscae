const html = require('nanohtml')
const CodeMirror = require('codemirror')
require('codemirror/mode/javascript/javascript')

const scadSerializer = require('../../utils/scadSerializer')

const scadEditorOptions = {
  mode: 'javascript',
  indentUnit: 2,
  smartIndent: false,
  indentWithTabs: false,
  lineNumbers: true,
  readOnly: true, // Read-only editor
  foldGutter: true
}

let scadEditor
let scadWrapper

/**
 * Create a HTML wrapper for the OpenSCAD output editor (single instance)
 */
const createScadWrapper = (state) => {
  if (!scadWrapper) {
    scadWrapper = html`
    <section class='popup-menu openscad-output' id='scad-output' key='scad-output' style='visibility:${state.activeTool === 'editor' ? 'visible' : 'hidden'}'>
    <textarea></textarea>
    <p style='position:absolute;top:0rem;right:1rem;color:gray;user-select:none;font-size:0.8rem;'>
      OpenSCAD Preview (Read-only)
    </p>
    </section>
    `
    scadWrapper.onkeydown = (e) => e.stopPropagation()
    scadWrapper.onkeyup = (e) => e.stopPropagation()

    // and add the editor
    scadEditor = CodeMirror.fromTextArea(scadWrapper.firstChild, scadEditorOptions)

    // inject style sheet for the editor if not already present
    const head = document.getElementsByTagName('HEAD')[0]
    const existingLinks = Array.from(head.querySelectorAll('link[rel="stylesheet"]'))
    const hasCodeMirrorCSS = existingLinks.some(link => link.href.includes('codemirror.css'))
    
    if (!hasCodeMirrorCSS) {
      const link = document.createElement('LINK')
      link.rel = 'stylesheet'
      link.href = './css/codemirror.css'
      head.appendChild(link)
    }
  }
  return scadWrapper
}

/**
 * Update the OpenSCAD editor with generated code
 */
const updateScadCode = (solids) => {
  if (!scadEditor) return

  const scadCode = scadSerializer.generateScadCodeFromSolids(solids || [])
  const currentCode = scadEditor.getValue()
  
  if (scadCode !== currentCode) {
    scadEditor.setValue(scadCode)
    scadEditor.refresh()
  }
}

/**
 * Create the OpenSCAD output wrapper for displaying generated code
 */
const scadOutputWrapper = (state, solids) => {
  const el = createScadWrapper(state)

  // Update visibility based on tool state
  if (state.activeTool === 'editor') {
    el.style.visibility = 'visible'
    
    // Update the code content with solids data
    if (solids) {
      updateScadCode(solids)
    } else {
      // Show empty message if no solids
      const emptyCode = scadSerializer.generateScadCodeFromSolids([])
      scadEditor.setValue(emptyCode)
    }
    
    // Refresh the editor to ensure proper display
    setTimeout(() => {
      if (scadEditor) scadEditor.refresh()
    }, 0)
  } else {
    el.style.visibility = 'hidden'
  }

  return el
}

/**
 * Get the current scad editor instance (for external updates)
 */
const getScadEditor = () => {
  return scadEditor
}

module.exports = {
  scadOutputWrapper,
  updateScadCode,
  getScadEditor
}
