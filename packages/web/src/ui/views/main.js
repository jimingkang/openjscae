const html = require('nanohtml')

const dom = (state, i18n, paramsCallbacktoStream, editorCallbackToStream, solids) => {
  const i18nFake = (x) => x
  i18nFake.translate = (x) => x
  i18n = i18n || i18nFake

  const options = require('./options')(state, i18n)
  const parameters = require('./designParameters')(state, paramsCallbacktoStream, i18n)
  const status = require('./status')(state, i18n)
  const help = require('./help')(state, i18n)

  const io = require('./io')(state, i18n)
  const editor = require('./editor').editorWrapper(state, editorCallbackToStream, i18n)
  const toolBar = require('./toolbar')(state, i18n)

  const viewer = require('./viewer')(state, i18n)
  const viewerControls = require('./viewerControls')(state, i18n)

  if (state.themes && state.themes.themeSettings) {
    // set the global CSS variables (theme)
    const { mainTextColor, secondaryTextColor } = state.themes.themeSettings
    const bodyEL = document.body
    bodyEL.style.setProperty('--main-text-color', `${mainTextColor}`)
    bodyEL.style.setProperty('--secondary-text-color', `${secondaryTextColor}`)
  }

  const output = html`
  <div id='container'>
    ${toolBar}

    <!-- bare bones essentials -->
    <!--Status information/errors-->
    ${status}

    <div id='mainWorkspace'>
      <main id='codeWorkspace'>
        <div class='editor-pane-header'>
          <div class='editor-title'>JavaScript Editor (Shift+Enter to render)</div>
          <div class='editor-actions'>
            <label for='projectNameInput'>Project</label>
            <input id='projectNameInput' type='text' value=${state.design.name || 'new-jscad-project'} />
            <button id='newProjectButton' type='button'>New Project</button>
            <button id='saveProjectButton' type='button'>Save Project</button>
            ${io}
          </div>
        </div>
        <div class='editor-pane-content'>
          ${editor}
        </div>
        <div id='bottomControls'>
          <label for='toggleAutoReload'>${i18n`auto reload`}</label>
          <input type='checkbox' id='toggleAutoReload' checked=${state.design.autoReload}/>
          ${viewerControls}
        </div>
      </main>
      <section id='viewerWorkspace'>
        ${viewer}
      </section>
    </div>

    <!--Params-->
    ${parameters}
    <!-- Options Popup -->
    ${options}
    <!-- Help Popup -->
    ${help}

  </div>
  `

  return output
}

module.exports = dom
