const workflow = window.WORKFLOW_DATA || []
const bom = { operations: {}, ...(window.BOM_DATA || {}) }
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

const escapeHtml = value => String(value || '').replace(/[&<>"']/g, char => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[char])

const textBlock = value => escapeHtml(value).replace(/\n/g, '<br>')

function unique (items) {
  return [...new Set(items.filter(Boolean))]
}

function operationKey (item) {
  return item.code.match(/^[A-Z]+\d+/)?.[0] || item.code
}

function bomOperationKeys (item) {
  const match = operationKey(item).match(/^([A-Z]+)(\d+)$/)
  if (!match) return [operationKey(item)]

  const family = match[1]
  const station = match[2]
  if (family === 'GRD') return [`GD${station}`, `GRD${station}`]
  if (family === 'FW' && (station === '10' || station === '20')) return ['FW10/20', `FW${station}`]
  return [`${family}${station}`]
}

function bomMatchForItem (item) {
  const keys = bomOperationKeys(item)
  const matchedKey = keys.find(key => bom.operations[key] && bom.operations[key].length) || keys[0]
  return {
    key: matchedKey,
    parts: (bom.operations[matchedKey] || [])
  }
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
  const bomParts = bomMatchForItem(item).parts
  return [
    item.code,
    item.name,
    item.wi,
    item.familyLabel,
    ...item.ppe,
    ...item.tools,
    ...item.materials,
    ...item.steps.flatMap(step => [step.action, step.keyPoint, step.consequence]),
    ...bomParts.flatMap(part => [
      part.partNo,
      part.description,
      part.chineseDescription,
      part.assembly && part.assembly.partNo,
      part.assembly && part.assembly.description
    ])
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

function stepImages (images) {
  if (!images || !images.length) return ''
  return `<div class="step-images">
    ${images.map((image, index) => `
      <a href="${escapeHtml(image.src)}" target="_blank" rel="noopener">
        <img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt || `Step image ${index + 1}`)}" loading="lazy">
      </a>
    `).join('')}
  </div>`
}

function formatQty (part) {
  const qty = part.qty == null ? '-' : part.qty
  const total = part.totalQty == null ? '-' : part.totalQty
  return `${qty} ${part.uom || ''}${total !== '-' ? ` / total ${total}` : ''}`.trim()
}

function partMatchesMaterials (item, part) {
  const haystack = item.materials.join(' ').toLowerCase()
  return haystack.includes(String(part.partNo || '').toLowerCase())
}

function groupedBomParts (parts) {
  return parts.reduce((acc, part) => {
    const assembly = part.assembly || { partNo: 'Top level', description: bom.product && bom.product.partNo }
    const key = `${assembly.partNo} ${assembly.description || ''}`
    if (!acc[key]) acc[key] = { assembly, parts: [] }
    acc[key].parts.push(part)
    return acc
  }, {})
}

function renderBomParts (item) {
  const match = bomMatchForItem(item)
  if (!match.parts.length) {
    return `<section>
      <h4 class="section-title">BOM Operation Parts</h4>
      <p class="muted">No BOM parts are allocated to ${escapeHtml(match.key)} in ${escapeHtml(bom.source || 'the BOM file')}.</p>
    </section>`
  }

  const groups = groupedBomParts(match.parts)
  const wiMaterialCount = match.parts.filter(part => partMatchesMaterials(item, part)).length

  return `<section>
    <div class="section-heading">
      <h4 class="section-title">BOM Operation Parts</h4>
      <span class="badge">${escapeHtml(match.key)} &middot; ${match.parts.length} parts</span>
    </div>
    <p class="muted bom-context">Mapped from ${escapeHtml(bom.source || 'BOM')} by operation column. ${wiMaterialCount} part(s) also appear in this WI page's extracted materials.</p>
    <div class="bom-groups">
      ${Object.values(groups).map(group => `
        <details class="bom-group" open>
          <summary>
            <strong>${escapeHtml(group.assembly.partNo)}</strong>
            <span>${escapeHtml(group.assembly.description || '')}</span>
            <em>${group.parts.length}</em>
          </summary>
          <div class="bom-table-wrap">
            <table class="bom-table">
              <thead>
                <tr>
                  <th>Part No</th>
                  <th>Description</th>
                  <th>Qty</th>
                  <th>BOM Allocation</th>
                </tr>
              </thead>
              <tbody>
                ${group.parts.map(part => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(part.partNo)}</strong>
                      ${partMatchesMaterials(item, part) ? '<span class="wi-match">WI material</span>' : ''}
                    </td>
                    <td>
                      ${escapeHtml(part.description)}
                      ${part.chineseDescription && part.chineseDescription !== part.description ? `<span>${escapeHtml(part.chineseDescription)}</span>` : ''}
                    </td>
                    <td>${escapeHtml(formatQty(part))}</td>
                    <td>${escapeHtml(part.operationValue)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </details>
      `).join('')}
    </div>
  </section>`
}

function renderDetail (item) {
  if (!item) {
    detail.innerHTML = '<div class="detail-body"><p class="muted">No matching process.</p></div>'
    return
  }

  detail.innerHTML = `
    <div class="detail-head">
      <div class="detail-title">
        <div>
          <span class="code">${escapeHtml(item.code)}</span>
          <h3>${escapeHtml(item.name)}</h3>
        </div>
        <button class="status-button detail-status" data-status-code="${item.code}">${escapeHtml(itemStatus(item))}</button>
      </div>
      <p class="muted">${escapeHtml(item.familyLabel)} &middot; Station ${escapeHtml(item.station)} &middot; ${escapeHtml(operatorName(item))} &middot; ${escapeHtml(item.date)} &middot; ${escapeHtml(item.version)} &middot; ${escapeHtml(item.wi)}</p>
    </div>
    <div class="detail-body">
      <div class="info-grid">
        <section class="info-box"><h4>PPE</h4>${chips(item.ppe)}</section>
        <section class="info-box"><h4>Tools</h4>${chips(item.tools)}</section>
        <section class="info-box"><h4>Parts / Materials</h4>${chips(item.materials)}</section>
      </div>

      ${renderBomParts(item)}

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
                ${stepImages(step.images)}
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

if (localStorage.getItem('sidebarCollapsed') === 'false') {
  document.body.classList.remove('sidebar-collapsed')
}

renderSummary()
render()
