const workflow = window.WORKFLOW_DATA || []
const stpOperationParts = window.STP_OP_PARTS || {}
const statusOptions = ['Not Started', 'In Progress', 'Hold', 'Done']
const statusClass = {
  'Not Started': 'not-started',
  'In Progress': 'in-progress',
  Hold: 'hold',
  Done: 'done'
}

function storedStatus () {
  try {
    return JSON.parse(localStorage.getItem('workflowStatus') || '{}')
  } catch (error) {
    return {}
  }
}

const state = {
  family: 'All',
  selected: workflow[0] && workflow[0].code,
  query: '',
  status: storedStatus(),
  view: 'instructions'
}

const familyTabs = document.querySelector('#familyTabs')
const flowRail = document.querySelector('#flowRail')
const detail = document.querySelector('#detail')
const searchInput = document.querySelector('#searchInput')
const swimlanes = document.querySelector('#swimlanes')
const statusSummary = document.querySelector('#statusSummary')
const viewTabs = document.querySelectorAll('[data-view-tab]')
const instructionsView = document.querySelector('#instructionsView')
const monitorView = document.querySelector('#monitorView')
const sidebarToggle = document.querySelector('#sidebarToggle')
const exportPdfButton = document.querySelector('#exportPdfButton')
const exportAllPdfButton = document.querySelector('#exportAllPdfButton')
const printAll = document.querySelector('#printAll')

const escapeHtml = value => String(value || '').replace(/[&<>"']/g, char => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[char])

const operationVideos = {
  'OP30-3': {
    src: 'assets/mp4/OP30-3 Install  sound insulation cover to Comp.一次焊后压缩机包棉1.mp4'
  },
  'OP30-4': {
    src: 'assets/mp4/OP30-4 Install radiator bracket安装散热水箱支架.mp4'
  },
  'OP30-6': {
    src: 'assets/mp4/OP30-6 Install plastic air vent and radiator outlet pipe安装排气阀、散热水箱出管.mp4'
  },
  'OP30-12': {
    src: 'assets/mp4/OP30-12 Install fan frames and copper tubes安装风机钣金、铜管安装.mp4'
  },
  'OP40-1': {
    src: 'assets/mp4/OP40-1-install-three-way-valve.mp4',
    poster: 'assets/OP40-1-image117.png'
  },
  'OP40-3': {
    src: 'assets/mp4/OP40-3 Install make-up pump to frame安装补水泵.mp4'
  },
  'OP70-1': {
    src: 'assets/mp4/OP70-1 Fan wire routing #1 风机线束走线1.mp4'
  },
  'OP70-2': {
    src: 'assets/mp4/OP70-2 Fan wire routing #2 风机线束走线2.mp4'
  },
  'OP70-3': {
    src: 'assets/mp4/OP70-3 Fan wire routing #3 风机线束走线3.mp4'
  },
  'OP70-4': {
    src: 'assets/mp4/OP70-4 Fan wire routing #4 风机线束走线4.mp4'
  },
  'OP70-5': {
    src: 'assets/mp4/OP70-5 High-voltage wire harness routing #1 高压线束走线1.mp4'
  }
}

const textBlock = value => escapeHtml(value).replace(/\n/g, '<br>')

function assetUrl (path) {
  return String(path || '').split('/').map(part => encodeURIComponent(part)).join('/')
}

function unique (items) {
  return [...new Set(items.filter(Boolean))]
}

function operationKey (item) {
  return item.code.match(/^[A-Z]+\d+/)?.[0] || item.code
}

function operatorName (item) {
  return `${operationKey(item)} Operator`
}

function itemStatus (item) {
  return state.status[item.code] || 'Not Started'
}

function saveStatus () {
  localStorage.setItem('workflowStatus', JSON.stringify(state.status))
}

function nextStatus (current) {
  const index = statusOptions.indexOf(current)
  return statusOptions[(index + 1) % statusOptions.length]
}

function familyCounts () {
  return workflow.reduce((acc, item) => {
    acc[item.family] = (acc[item.family] || 0) + 1
    return acc
  }, {})
}

function matchesQuery (item) {
  const query = state.query.trim().toLowerCase()
  if (!query) return true
  const stpParts = stpOperationParts[item.code] || []
  return [
    item.code,
    item.name,
    item.wi,
    item.familyLabel,
    ...item.ppe,
    ...item.tools,
    ...item.materials,
    ...stpParts.flatMap(part => [part.materialCode, part.material, part.stpNames]),
    ...item.steps.flatMap(step => [step.action, step.keyPoint, step.consequence])
  ].join(' ').toLowerCase().includes(query)
}

function filteredItems () {
  return workflow.filter(item => {
    const familyMatch = state.family === 'All' || item.family === state.family
    return familyMatch && matchesQuery(item)
  })
}

function renderTabs () {
  const counts = familyCounts()
  const families = ['All', ...unique(workflow.map(item => item.family))]
  familyTabs.innerHTML = families.map(family => {
    const active = family === state.family ? ' active' : ''
    const label = family === 'All' ? 'All Processes' : workflow.find(item => item.family === family).familyLabel
    const count = family === 'All' ? workflow.length : counts[family]
    return `<button class="tab-button${active}" data-family="${family}"><span>${escapeHtml(label)}</span><strong>${count}</strong></button>`
  }).join('')
}

function renderSummary () {
  document.querySelector('#tabCount').textContent = workflow.length
  document.querySelector('#stepCount').textContent = workflow.reduce((sum, item) => sum + item.steps.length, 0)
  document.querySelector('#toolCount').textContent = unique(workflow.flatMap(item => item.tools)).length
  const first = workflow[0]
  document.querySelector('#versionMeta').textContent = first ? first.version : '-'
  document.querySelector('#dateMeta').textContent = first ? first.date : '-'
}

function renderSidebarState () {
  const collapsed = document.body.classList.contains('sidebar-collapsed')
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed))
  sidebarToggle.textContent = collapsed ? 'Show Filters' : 'Hide Filters'
}

function renderStatusSummary () {
  const counts = statusOptions.reduce((acc, status) => {
    acc[status] = 0
    return acc
  }, {})

  workflow.forEach(item => {
    counts[itemStatus(item)] += 1
  })

  statusSummary.innerHTML = statusOptions.map(status => `
    <span class="status-pill ${statusClass[status]}">${escapeHtml(status)}: ${counts[status]}</span>
  `).join('')
}

function renderFlow (items) {
  flowRail.innerHTML = items.map(item => {
    const active = item.code === state.selected ? ' active' : ''
    const status = itemStatus(item)
    return `<button class="flow-node${active}" data-code="${item.code}">
      <strong>${escapeHtml(item.code)}</strong>
      <span>${escapeHtml(item.name)}</span>
      <em class="${statusClass[status]}">${escapeHtml(status)}</em>
    </button>`
  }).join('')
}

function renderSwimlanes (items) {
  const lanes = items.reduce((acc, item) => {
    const operator = operatorName(item)
    if (!acc[operator]) acc[operator] = []
    acc[operator].push(item)
    return acc
  }, {})

  swimlanes.innerHTML = Object.entries(lanes).map(([operator, laneItems]) => {
    const doneCount = laneItems.filter(item => itemStatus(item) === 'Done').length
    const progress = Math.round((doneCount / laneItems.length) * 100)
    return `<section class="swimlane">
      <header class="swimlane-head">
        <div>
          <strong>${escapeHtml(operator)}</strong>
          <span>${laneItems.length} processes</span>
        </div>
        <meter min="0" max="100" value="${progress}"></meter>
      </header>
      <div class="lane-cards">
        ${laneItems.map(item => {
          const status = itemStatus(item)
          return `<article class="lane-card ${statusClass[status]}" data-code="${item.code}">
            <button class="lane-main" data-code="${item.code}">
              <strong>${escapeHtml(item.code)}</strong>
              <span>${escapeHtml(item.name)}</span>
            </button>
            <button class="status-button" data-status-code="${item.code}">${escapeHtml(status)}</button>
          </article>`
        }).join('')}
      </div>
    </section>`
  }).join('')
}

function renderViewTabs () {
  viewTabs.forEach(tab => {
    tab.classList.toggle('active', tab.dataset.viewTab === state.view)
    tab.setAttribute('aria-selected', String(tab.dataset.viewTab === state.view))
  })
  instructionsView.hidden = state.view !== 'instructions'
  monitorView.hidden = state.view !== 'monitor'
}

function chips (items) {
  if (!items.length) return '<p class="muted">No extracted items.</p>'
  return `<div class="chips">${items.map(item => `<span class="chip">${escapeHtml(item)}</span>`).join('')}</div>`
}

function stpPartsHtml (item) {
  const parts = stpOperationParts[item.code] || []
  if (!parts.length) return ''

  return `<section class="stp-parts">
    <div class="section-heading">
      <h4 class="section-title">STP Matched Parts</h4>
      <span>${parts.length} matched</span>
    </div>
    <div class="stp-table-wrap">
      <table class="stp-table">
        <thead>
          <tr>
            <th>Part No.</th>
            <th>WI Qty</th>
            <th>STP Qty</th>
            <th>Part Description</th>
            <th>STP Name</th>
          </tr>
        </thead>
        <tbody>
          ${parts.map(part => `
            <tr>
              <td><strong>${escapeHtml(part.materialCode)}</strong></td>
              <td>${escapeHtml(part.expectedQtyFromWIText || '-')}</td>
              <td>${escapeHtml(part.stepOccurrenceQty || '-')}</td>
              <td>${escapeHtml(part.material)}</td>
              <td>${escapeHtml(part.stpNames || part.materialCode)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
    <p class="muted stp-note">STP Qty is the total occurrence count found in the full STEP assembly. Use WI/BOM for operation quantity.</p>
  </section>`
}

function stepImages (images, loading = 'lazy') {
  if (!images || !images.length) return ''
  return `<div class="step-images">
    ${images.map((image, index) => `
      <a href="${escapeHtml(image.src)}" target="_blank" rel="noopener">
        <img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt || `Step image ${index + 1}`)}" loading="${escapeHtml(loading)}">
      </a>
    `).join('')}
  </div>`
}

function firstStepImage (item) {
  return item.steps.flatMap(step => step.images || [])[0]?.src || ''
}

function operationVideoHtml (item) {
  const video = operationVideos[item.code]
  if (!video) return ''

  const poster = video.poster || firstStepImage(item)
  const posterAttr = poster ? ` poster="${escapeHtml(assetUrl(poster))}"` : ''

  return `<section class="op-video">
    <h4 class="section-title">Assembly Video - ${escapeHtml(item.code)}</h4>
    <video class="op-video-player" controls preload="metadata" playsinline${posterAttr}>
      <source src="${escapeHtml(assetUrl(video.src))}" type="video/mp4">
      Your browser does not support embedded video playback.
    </video>
  </section>`
}

function selectedItem () {
  return workflow.find(item => item.code === state.selected)
}

function printableTitle (value) {
  return String(value || 'Workflow').replace(/[\\/:*?"<>|]/g, '-')
}

function waitForImages (container) {
  const images = [...container.querySelectorAll('img')]
  if (!images.length) return Promise.resolve()

  const loaded = Promise.all(images.map(image => {
    if (image.complete) return Promise.resolve()
    return new Promise(resolve => {
      image.addEventListener('load', resolve, { once: true })
      image.addEventListener('error', resolve, { once: true })
    })
  }))

  const timeout = new Promise(resolve => {
    window.setTimeout(resolve, 10000)
  })

  return Promise.race([loaded, timeout])
}

function exportCurrentPdf () {
  const item = selectedItem()
  const originalTitle = document.title
  const originalView = state.view
  const fileTitle = item ? `${item.code} ${item.wi}` : 'Workflow'

  const cleanup = () => {
    document.title = originalTitle
    document.body.classList.remove('printing')
    document.body.classList.remove('printing-all')
    state.view = originalView
    printAll.innerHTML = ''
    render()
    window.removeEventListener('afterprint', cleanup)
  }

  state.view = 'instructions'
  document.body.classList.add('printing')
  document.title = printableTitle(fileTitle)
  render()

  window.addEventListener('afterprint', cleanup)
  window.setTimeout(() => {
    window.print()
  }, 100)
}

function detailHtml (item, options = {}) {
  const { includeStatus = true, imageLoading = 'lazy', includeVideo = true } = options
  return `
    <div class="detail-head">
      <div class="detail-title">
        <div>
          <span class="code">${escapeHtml(item.code)}</span>
          <h3>${escapeHtml(item.name)}</h3>
        </div>
        ${includeStatus ? `<button class="status-button detail-status" data-status-code="${item.code}">${escapeHtml(itemStatus(item))}</button>` : ''}
      </div>
      <p class="muted">${escapeHtml(item.familyLabel)} &middot; Station ${escapeHtml(item.station)} &middot; ${escapeHtml(operatorName(item))} &middot; ${escapeHtml(item.date)} &middot; ${escapeHtml(item.version)} &middot; ${escapeHtml(item.wi)}</p>
    </div>
    <div class="detail-body">
      <div class="info-grid">
        <section class="info-box"><h4>PPE</h4>${chips(item.ppe)}</section>
        <section class="info-box"><h4>Tools</h4>${chips(item.tools)}</section>
        <section class="info-box"><h4>Parts / Materials</h4>${chips(item.materials)}</section>
      </div>

      ${stpPartsHtml(item)}

      ${includeVideo ? operationVideoHtml(item) : ''}

      <section>
        <h4 class="section-title">Workflow Steps</h4>
        <div class="steps">
          ${item.steps.map(step => `
            <div class="step">
              <span class="step-num">${step.no}</span>
              <div>
                <p>${textBlock(step.action)}</p>
                ${step.keyPoint ? `<p class="note"><strong>Key point:</strong> ${textBlock(step.keyPoint)}</p>` : ''}
                ${step.consequence ? `<p class="note"><strong>Consequence:</strong> ${textBlock(step.consequence)}</p>` : ''}
                ${stepImages(step.images, imageLoading)}
              </div>
            </div>
          `).join('')}
        </div>
      </section>

      <section>
        <h4 class="section-title">Product Control</h4>
        <div class="controls">
          ${item.controls.map(control => `
            <div class="control-card">
              <strong>${escapeHtml(control.requirement)}</strong>
              <p>${textBlock(control.action)}</p>
              ${control.responsible ? `<p class="muted">${escapeHtml(control.responsible)}</p>` : ''}
            </div>
          `).join('')}
        </div>
      </section>
    </div>
  `
}

function renderDetail (item) {
  if (!item) {
    detail.innerHTML = '<div class="detail-body"><p class="muted">No matching process.</p></div>'
    return
  }

  detail.innerHTML = detailHtml(item, { includeStatus: true })
}

function allOperationsHtml () {
  const first = workflow[0]
  const date = first ? first.date : '-'
  const version = first ? first.version : '-'

  return `
    <header class="print-cover">
      <span class="code">WI-ME-36</span>
      <h1>All Operation Work Instructions</h1>
      <p class="muted">NeoVolta 60kW Horizontal Chiller &middot; ${workflow.length} operations &middot; ${escapeHtml(date)} &middot; ${escapeHtml(version)}</p>
    </header>
    ${workflow.map(item => `
      <article class="detail print-operation">
        ${detailHtml(item, { includeStatus: false, imageLoading: 'eager', includeVideo: false })}
      </article>
    `).join('')}
  `
}

function exportAllPdf () {
  const originalTitle = document.title

  const cleanup = () => {
    document.title = originalTitle
    document.body.classList.remove('printing')
    document.body.classList.remove('printing-all')
    printAll.innerHTML = ''
    window.removeEventListener('afterprint', cleanup)
  }

  printAll.innerHTML = allOperationsHtml()
  document.body.classList.add('printing')
  document.body.classList.add('printing-all')
  document.title = printableTitle('WI-ME-36 All Operation Work Instructions')

  window.addEventListener('afterprint', cleanup)
  waitForImages(printAll).then(() => {
    window.setTimeout(() => {
      window.print()
    }, 100)
  })
}

function render () {
  const items = filteredItems()
  if (!items.some(item => item.code === state.selected)) {
    state.selected = items[0] && items[0].code
  }
  renderTabs()
  renderViewTabs()
  renderSidebarState()
  renderStatusSummary()
  renderFlow(items)
  renderSwimlanes(items)
  renderDetail(workflow.find(item => item.code === state.selected))
}

familyTabs.addEventListener('click', event => {
  const button = event.target.closest('[data-family]')
  if (!button) return
  state.family = button.dataset.family
  render()
})

document.body.addEventListener('click', event => {
  if (event.target.closest('#sidebarToggle')) {
    document.body.classList.toggle('sidebar-collapsed')
    localStorage.setItem('sidebarCollapsed', String(document.body.classList.contains('sidebar-collapsed')))
    renderSidebarState()
    return
  }

  const viewTab = event.target.closest('[data-view-tab]')
  if (viewTab) {
    state.view = viewTab.dataset.viewTab
    render()
    return
  }

  const statusButton = event.target.closest('[data-status-code]')
  if (statusButton) {
    const code = statusButton.dataset.statusCode
    const item = workflow.find(process => process.code === code)
    if (!item) return
    state.status[code] = nextStatus(itemStatus(item))
    saveStatus()
    render()
    return
  }

  const button = event.target.closest('[data-code]')
  if (!button) return
  state.selected = button.dataset.code
  render()
})

searchInput.addEventListener('input', event => {
  state.query = event.target.value
  render()
})

exportPdfButton.addEventListener('click', exportCurrentPdf)
exportAllPdfButton.addEventListener('click', exportAllPdf)

if (localStorage.getItem('sidebarCollapsed') === 'false') {
  document.body.classList.remove('sidebar-collapsed')
}

renderSummary()
render()
