const html = require('nanohtml')

const CodeMirror = require('codemirror')
const { saveAs } = require('file-saver')
require('codemirror/mode/javascript/javascript')
require('codemirror/addon/hint/javascript-hint')

const editorOptions = {
  mode: 'javascript',
  indentUnit: 2,
  smartIndent: false,
  indentWithTabs: false,
  lineNumbers: true,
  autofocus: true
}

let editor
let wrapper
let editorCallback
const defaultProjectName = 'new-jscad-project'

const sanitizeProjectName = (projectName) => {
  projectName = (projectName || defaultProjectName).trim().toLowerCase()
  projectName = projectName.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return projectName || defaultProjectName
}

const getProjectNameFromDom = () => {
  const input = window.document.getElementById('projectNameInput')
  return sanitizeProjectName(input ? input.value : defaultProjectName)
}

const setFemStatus = (message) => {
  const status = window.document.getElementById('femCompileStatus')
  if (status) status.textContent = message
}

const setFemPreview = (payload) => {
  const preview = window.document.getElementById('femResultPreview')
  if (!preview) return
  if (!payload || !payload.previewSvg) {
    preview.innerHTML = ''
    return
  }

  const stats = payload.stats || {}
  const maxDisplacement = Number.isFinite(stats.maxDisplacement) ? stats.maxDisplacement.toExponential(6) : 'n/a'
  preview.innerHTML = `
    <div class="fem-preview-title">FEM VTK Preview</div>
    ${payload.previewSvg}
    <div class="fem-preview-meta">
      ${stats.points || 0} points | ${stats.cells || 'cells n/a'} | max displacement ${maxDisplacement} m
    </div>
  `
}

const loadFemResultInViewer = (payload, projectName) => {
  if (!editorCallback || !payload || !payload.viewerSource) return

  const resultName = `${projectName}-fem-result`
  editorCallback.callback({
    type: 'read',
    id: 'loadRemote',
    data: [{
      name: resultName,
      fullPath: `/${resultName}`,
      children: [
        {
          ext: 'json',
          fullPath: `/${resultName}/package.json`,
          mimetype: 'application/json',
          name: 'package.json',
          source: JSON.stringify({ name: resultName, version: '1.0.0', main: 'index.js' }, null, 2)
        },
        {
          ext: 'js',
          fullPath: `/${resultName}/index.js`,
          mimetype: 'javascript',
          name: 'index.js',
          source: payload.viewerSource
        }
      ]
    }]
  })
}

const unique = (items) => items.filter((item, index) => item && items.indexOf(item) === index)

const getFemBackendUrls = (path) => {
  const configuredUrl = window.localStorage && window.localStorage.getItem('jscad:femBackendUrl')
  const configuredPort = window.localStorage && window.localStorage.getItem('jscad:femBackendPort')
  const location = window.location || {}
  const hostname = location.hostname || 'localhost'
  const port = configuredPort || '8090'

  return unique([
    configuredUrl && `${configuredUrl.replace(/\/+$/, '')}${path}`,
    location.origin && `${location.origin}${path}`,
    `http://${hostname}:${port}${path}`,
    `http://localhost:${port}${path}`,
    `http://127.0.0.1:${port}${path}`
  ])
}

const readPayload = async (response) => {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch (error) {
    return { error: text }
  }
}

const postFemPayload = async (path, payload) => {
  const urls = getFemBackendUrls(path)
  const errors = []
  const backendErrors = []

  for (const url of urls) {
    try {
      const response = await window.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      })
      const data = await readPayload(response)
      if (response.ok) return data
      if (response.status === 404) {
        errors.push(`${url}: ${data.error || response.status}`)
      } else {
        backendErrors.push(`${url}: ${data.error || response.status}`)
      }
    } catch (error) {
      errors.push(`${url}: ${error.message}`)
    }
  }

  if (backendErrors.length > 0) throw new Error(backendErrors.join('; '))
  throw new Error(`Cannot reach FEM backend. Tried ${errors.join('; ')}. Start it with PORT=8090 npm run compiler:freecad, or set localStorage jscad:femBackendUrl.`)
}

const compileFemFromEditor = async () => {
  if (!editor) return

  const projectName = getProjectNameFromDom()
  setFemStatus('Compiling FEM...')
  try {
    const payload = await postFemPayload('/plugins/fem/compile/freecad', {
      source: editor.getValue(),
      filename: `${projectName}.js`
    })

    const blob = new window.Blob([payload.python], { type: 'text/x-python;charset=utf-8' })
    saveAs(blob, `${projectName}.FreeCAD.py`)
    setFemStatus('FEM Python saved.')
  } catch (error) {
    console.error(error)
    setFemStatus(`FEM failed: ${error.message}`)
  }
}

const solveFemFromEditor = async () => {
  if (!editor) return

  const projectName = getProjectNameFromDom()
  setFemStatus('Solving FEM...')
  setFemPreview()
  try {
    const payload = await postFemPayload('/plugins/fem/solve/openscad', {
      source: editor.getValue(),
      filename: `${projectName}.js`
    })

    setFemStatus(payload.solved === false
      ? (payload.message || 'Preview mapped to viewer.')
      : (payload.message || `FEM solved and mapped to viewer: ${payload.relativeOutputDir || payload.resultsPath || payload.outputDir}`))
    setFemPreview(payload)
    loadFemResultInViewer(payload, projectName)
  } catch (error) {
    console.error(error)
    setFemStatus(`FEM failed: ${error.message}`)
  }
}

const findEntryByPath = (entries, fullPath) => {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry.fullPath === fullPath) return entry
    if (entry.children) {
      const match = findEntryByPath(entry.children, fullPath)
      if (match) return match
    }
  }
  return undefined
}

/*
 * Create a file tree from the contents of the editor
 */
const createFileTree = (editor) => {
  const source = editor.getValue()
  if (source && source.length > 0) {
    const projectName = getProjectNameFromDom()
    return [{
      name: projectName,
      fullPath: `/${projectName}`,
      children: [
        {
          ext: 'json',
          fullPath: `/${projectName}/package.json`,
          mimetype: 'application/json',
          name: 'package.json',
          source: JSON.stringify({ name: projectName, version: '1.0.0', main: 'index.js' }, null, 2)
        },
        {
          ext: 'js',
          fullPath: `/${projectName}/index.js`,
          mimetype: 'javascript',
          name: 'index.js',
          source
        }
      ]
    }]
  }
  return null
}

/*
 * Create a HTML wrapper for the editor (single instance)
 */
const createWrapper = (state, callbackToStream) => {
  editorCallback = callbackToStream
  if (!wrapper) {
    wrapper = html`
    <section id='editor' key='editor'>
    <textarea>
    </textarea>
    <p class='renderHotkeyHelp'>
      Press 'shift + enter' to render!
      <input type='button' value='Compile FEM' id='femCompileBtn'/>
      <input type='button' value='Solve FEM' id='femSolveBtn'/>
      <span id='femCompileStatus'></span>
    </p>
    <div id='femResultPreview'></div>
    </section>
    `
    wrapper.onkeydown = (e) => e.stopPropagation()
    wrapper.onkeyup = (e) => e.stopPropagation()

    // and add the editor
    editor = CodeMirror.fromTextArea(wrapper.firstChild, editorOptions)

    editor.setOption('extraKeys', {
      Tab: (cm) => {
        const spaces = Array(cm.getOption('indentUnit') + 1).join(' ')
        cm.replaceSelection(spaces)
      }
    })

    // inject style sheet for the editor
    const head = document.getElementsByTagName('HEAD')[0]
    const link = document.createElement('LINK')
    link.rel = 'stylesheet'
    link.href = './css/codemirror.css'
    head.appendChild(link)

    const femCompileBtn = wrapper.querySelector('#femCompileBtn')
    femCompileBtn.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      compileFemFromEditor()
    }

    const femSolveBtn = wrapper.querySelector('#femSolveBtn')
    femSolveBtn.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      solveFemFromEditor()
    }
  }
  return wrapper
}

/*
 * Create the editor wrapper for handling changes to file contents.
 *
 * Note: Only the contents of a single file are loaded into the editor. No projects.
 * Note: Only the contents of javascript files are loaded into the editor. No external formats.
 */
const editorWrapper = (state, editorCallbackToStream) => {
  const el = createWrapper(state, editorCallbackToStream)

  // and adjust the state
  if (state.activeTool === 'editor' || state.activeTool === undefined) {
    el.focus()

    let compileShortcut = state.shortcuts.find((shortcut) => shortcut.args === 'reevaluate')
    if (!compileShortcut) compileShortcut = { args: 'Shift-Enter' }
    let key = compileShortcut.key.toUpperCase()
    // can you say PAIN? codemirror has very specific control prefixes!
    key = key.replace(/enter/i, 'Enter')
    key = key.replace(/alt[+-]/i, 'Alt-')
    key = key.replace(/cmd[+-]/i, 'Cmd-')
    key = key.replace(/control[+-]/i, 'Ctrl-')
    key = key.replace(/shift[+-]/i, 'Shift-')

    const extraKeys = {
      Tab: (cm) => {
        const spaces = Array(cm.getOption('indentUnit') + 1).join(' ')
        cm.replaceSelection(spaces)
      }
    }
    extraKeys[key] = (cm) => {
      const fileTree = createFileTree(cm)
      if (fileTree) editorCallbackToStream.callback({ type: 'read', id: 'loadRemote', data: fileTree })
    }
    editor.setOption('extraKeys', extraKeys)

    editor.focus()
    editor.scrollIntoView({ line: 0, ch: 0 })
    // workaround to make content appear without clicking the editor after loading an example
    // call the refresh in a setTimeout to force js to run it in the next global event loop
    setTimeout(() => editor.refresh(), 0)
  }

  // and adjust the contents if any
  if (state.design && state.design.filesAndFolders) {
    const file0 = findEntryByPath(state.design.filesAndFolders, state.design.mainPath) || state.design.filesAndFolders[0]
    if (file0 && !file0.children) {
      let source = file0.source ? file0.source : ''
      if (file0.mimetype) {
        if (file0.mimetype.indexOf('javascript') < 0) source = '// imported from external format'
      } else {
        source = '// imported from project'
      }
      const prevsource = editor.getValue()
      if (source !== prevsource) {
        editor.focus()
        editor.setValue(source)
        editor.setCursor(0, 0)
        editor.refresh()
      }
    }
  }

  return el
}

module.exports = {
  editorWrapper
}
