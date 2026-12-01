import { useEffect, useState, useSyncExternalStore } from 'react'

export type WorkspaceTools = {
  source: 'indexeddb' | 'file'
  isImporting: boolean
  isClearing: boolean
  replayRunning: boolean
  transferToFile: () => void
  importProject: () => void
  importRxAI: () => void
  importReplay: () => void
  importLocalReplay: (name: string) => void
  clear: () => void
}

type WorkspaceToolsStore = {
  getSnapshot: () => WorkspaceTools | null
  subscribe: (listener: () => void) => () => void
  update: (tools: WorkspaceTools) => void
}

export function createWorkspaceToolsStore(): WorkspaceToolsStore {
  let current: WorkspaceTools | null = null
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => current,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    update: (tools) => { current = tools; listeners.forEach((listener) => listener()) },
  }
}

function WorkspaceToolsPanel({ store }: { store: WorkspaceToolsStore }) {
  const tools = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [recordings, setRecordings] = useState<Array<{ name: string }>>([])
  const [selected, setSelected] = useState('')
  const [listError, setListError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/__showcase/rxai', { signal: controller.signal })
      .then((response) => { if (!response.ok) throw new Error('读取本地记录失败'); return response.json() })
      .then((items: Array<{ name: string }>) => {
        setRecordings(items)
        setSelected((current) => items.some((item) => item.name === current) ? current : (items[0]?.name ?? ''))
        setListError('')
      })
      .catch((error) => { if (!controller.signal.aborted) setListError(error instanceof Error ? error.message : '读取本地记录失败') })
    return () => controller.abort()
  }, [refreshKey])
  if (!tools) return null

  return (
    <div className="workspace-tools">
      <p className="workspace-tools-source">当前保存位置：{tools.source === 'file' ? '本地 .ui' : 'IndexedDB'}</p>
      <section>
        <h3>工作区文件</h3>
        <button type="button" onClick={tools.transferToFile}>转存 .ui</button>
        <button type="button" disabled={tools.isImporting} onClick={tools.importProject}>
          {tools.isImporting ? '导入中…' : '导入 .ui / JSON'}
        </button>
        <button type="button" disabled={tools.isClearing} onClick={tools.clear}>
          {tools.isClearing ? '清空中…' : '清空工作区'}
        </button>
      </section>
      <section>
        <h3>对话</h3>
        <button type="button" onClick={tools.importRxAI}>导入 .rxai 对话</button>
      </section>
      <section>
        <h3>问题排查</h3>
        <label htmlFor="showcase-replay-file">本地复现记录（rxai-files）</label>
        <select id="showcase-replay-file" value={selected} disabled={tools.replayRunning || !recordings.length} onChange={(event) => setSelected(event.target.value)}>
          {recordings.length === 0 && <option value="">暂无本地记录</option>}
          {recordings.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
        </select>
        {listError && <span className="workspace-tools-error">{listError}</span>}
        <button type="button" disabled={tools.replayRunning || !selected} onClick={() => tools.importLocalReplay(selected)}>导入选中记录</button>
        <button type="button" disabled={tools.replayRunning} onClick={() => setRefreshKey((key) => key + 1)}>刷新本地记录</button>
        <button type="button" disabled={tools.replayRunning} onClick={tools.importReplay}>选择其他 .rxai 文件</button>
      </section>
    </div>
  )
}

/** Register a custom editor without rebuilding the designer configuration on state changes. */
export function createWorkspaceEditView(store: WorkspaceToolsStore) {
  return {
    editorAppender(editConfig: { type?: string }) {
      if (editConfig.type === 'showcaseWorkspaceTools') return <WorkspaceToolsPanel store={store} />
    },
    items(_props: unknown, category: { title?: string; items?: unknown[] }) {
      category.title = ''
      category.items = [{ items: [{
        title: '工作区工具',
        type: 'showcaseWorkspaceTools',
        value: { get() {}, set() {} },
      }] }]
    },
  }
}
