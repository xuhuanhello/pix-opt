import { useState, useRef, useEffect } from 'react'
import {
  Clock3,
  Plus,
  X,
  Trash2,
  Check,
  Settings,
  SlidersHorizontal,
  RefreshCcw,
  LoaderCircle,
  Server,
  ChevronRight,
} from 'lucide-react'
import { rpc, type Profile } from './bridge'
import { endpoints, isLocal, localTools, resolveEndpoint, modelListUrl, type Protocol } from '../protocol'
import { keys } from './controls'
import { AuthInput, BaseUrlInput, ModelSelect, ProviderSelect } from './selector'

const choices = (Object.keys(endpoints) as Protocol[]).map((id) => ({
  id,
  name: endpoints[id].title,
  baseUrl: isLocal(id) ? '本机 · ' + localTools[id].command : endpoints[id].base,
  needsApiKey: !isLocal(id),
}))
type Prefs = { stamp: string; autosaveSeconds: number; installed: string[]; profiles: Profile[] }
const general = ':general:'
type Props = {
  selected?: string
  onInterval: (seconds: number) => void
  config: string
  close: () => void
  onChange: (p: Profile[], name: string) => void
}
export default function ProviderSettings({ selected, close, onChange, config, onInterval }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [prefs, set] = useState<Prefs>(),
    [current, select] = useState(selected ?? general),
    [busy, working] = useState(false),
    [dirty, mark] = useState(false)
  const [error, fail] = useState(''),
    [pending, ask] = useState<{ next: string | null } | null>(null)
  const old = prefs?.profiles.find((p) => p.name === current)
  function load() {
    fail('')
    rpc({ op: 'preferences' })
      .then((data: Prefs) => {
        set(data)
        select(
          selected === undefined
            ? general
            : selected === ''
              ? ''
              : (data.profiles.find((p) => p.name === selected)?.name ?? data.profiles[0]?.name ?? ''),
        )
      })
      .catch((e) => fail(e.message))
  }
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    load()
    return () => node.close()
  }, [])
  function navigate(name: string | null) {
    if (busy) return
    if (name === current && name !== '') return
    if (dirty) {
      ask({ next: name })
      return
    }
    if (name === null) {
      close()
      return
    }
    select(name)
  }
  const exit = () => navigate(null)
  return (
    <dialog
      ref={dialog}
      aria-label="设置"
      className="settings"
      onCancel={(e) => {
        e.preventDefault()
        exit()
      }}
    >
      <div className="settings-top">
        <Settings />
        <h2>设置</h2>
        <div className="spacer" />
        <button aria-label="关闭设置" title="关闭设置" disabled={busy} onClick={exit}>
          <X />
        </button>
      </div>
      {pending !== null ? (
        <div className="discard">
          <h3>放弃未保存的修改？</h3>
          <div className="pair">
            <button onClick={() => ask(null)}>继续编辑</button>
            <button
              className="outline-danger"
              onClick={() => {
                mark(false)
                ask(null)
                if (pending.next === null) close()
                else select(pending.next)
              }}
            >
              放弃修改
            </button>
          </div>
        </div>
      ) : null}
      {error && (
        <div className="discard">
          <p role="alert">{error}</p>
          <button onClick={load}>
            <RefreshCcw />
            重新读取
          </button>
        </div>
      )}
      {prefs && (
        <div className="settings-body" inert={pending !== null}>
          <div className="providers">
            <button
              disabled={busy}
              onClick={() => navigate(general)}
              className={current === general ? 'selected' : ''}
            >
              <SlidersHorizontal />
              通用设置
            </button>
            <h3>模型服务</h3>
            <button
              disabled={busy || !current}
              onClick={() => navigate('')}
              className={'new-service ' + (!current ? 'selected' : '')}
            >
              <Plus />
              添加服务
            </button>
            {prefs.profiles.map((p) => (
              <button
                disabled={busy}
                key={p.name}
                title={p.name + (p.ready ? '' : '，还没装好对应的命令行工具')}
                className={p.name === current ? 'selected' : ''}
                onClick={() => navigate(p.name)}
              >
                <i className={p.ready ? 'available' : 'missing'} />
                <span>{p.name}</span>
                {!p.ready && <small>未安装</small>}
              </button>
            ))}
          </div>
          {current === general ? (
            <General
              config={config}
              prefs={prefs}
              busy={busy}
              mark={mark}
              working={working}
              exit={exit}
              save={(seconds) => {
                onInterval(seconds)
                close()
              }}
            />
          ) : (
            <Editor
              key={current}
              prefs={prefs}
              old={old}
              busy={busy}
              working={working}
              mark={mark}
              exit={exit}
              changed={(data, name, deleted) => {
                mark(false)
                set(data)
                onChange(data.profiles, name)
                select(name)
                if (!deleted) close()
              }}
            />
          )}
        </div>
      )}
      {!prefs && !error && <div className="discard">读取中…</div>}
    </dialog>
  )
}
function General({
  prefs,
  config,
  save,
  mark,
  busy,
  working,
  exit,
}: Omit<EditorProps, 'old' | 'changed'> & { config: string; save: (s: number) => void }) {
  const [seconds, set] = useState(String(prefs.autosaveSeconds)),
    [error, fail] = useState('')
  async function apply() {
    working(true)
    try {
      const result = await rpc({ op: 'saveInterval', input: Number(seconds) })
      save(result.autosaveSeconds)
    } catch (e: any) {
      fail(e.message)
    } finally {
      working(false)
    }
  }
  return (
    <div className="provider-editor">
      <div className="editor-scroll general">
        <div className="service-name">
          <Clock3 />
          <strong>流程与笔触</strong>
        </div>
        <label className="setting-line">
          自动保存间隔
          <span className="seconds">
            <input
              aria-label="自动保存间隔"
              type="number"
              min={0}
              max={3600}
              step={1}
              value={seconds}
              disabled={busy}
              onChange={(e) => {
                set(e.target.value)
                mark(true)
              }}
            />
            秒
          </span>
        </label>
        <div className="intervals">
          {[0, 30, 60, 180, 300].map((s) => (
            <button
              key={s}
              disabled={busy}
              aria-pressed={seconds === String(s)}
              onClick={() => {
                set(String(s))
                mark(s !== prefs.autosaveSeconds)
              }}
            >
              {s === 0 ? '仅手动' : s < 60 ? s + ' 秒' : s / 60 + ' 分钟'}
            </button>
          ))}
        </div>
        <small>只保存有改动的流程和笔触。按 {keys('s')} 可立即保存。</small>
        <div className="config-path">
          <strong>配置文件</strong>
          <code>{config}</code>
        </div>
      </div>
      {error && (
        <div className="service-error" role="alert">
          {error}
        </div>
      )}
      <div className="settings-actions">
        <div className="spacer" />
        <button disabled={busy} onClick={exit}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy || !seconds || !Number.isInteger(+seconds) || +seconds < 0 || +seconds > 3600}
          onClick={apply}
        >
          <Check />
          保存设置
        </button>
      </div>
    </div>
  )
}
type EditorProps = {
  prefs: Prefs
  old?: Profile
  busy: boolean
  working: (b: boolean) => void
  mark: (b: boolean) => void
  exit: () => void
  changed: (data: Prefs, name: string, deleted?: boolean) => void
}
function Editor({ prefs, old, busy, working, mark, exit, changed }: EditorProps) {
  const [name, rename] = useState(old?.name || ''),
    [type, protocol] = useState<Protocol>(old?.type || 'openai')
  const [full, setFull] = useState(!!old),
    [address, setAddress] = useState(old?.endpoint ?? endpoints.openai.base)
  const [model, setModel] = useState(old?.model || ''),
    [strength, mix] = useState(old?.strength ?? 0.28)
  const [showTypes, openTypes] = useState(false),
    [showModels, openModels] = useState(false)
  const [secret, setSecret] = useState(''),
    [clearKey, clear] = useState(false)
  const [models, received] = useState<string[]>([]),
    [note, status] = useState(''),
    [error, fail] = useState(''),
    [deleting, remove] = useState(false)
  const endpoint = resolveEndpoint(type, address, full)
  const provider = choices.find((x) => x.id === type)!
  const same = old && old.endpoint === endpoint && old.type === type
  const local = isLocal(type) ? localTools[type] : undefined
  const keep = same && old.hasKey && !clearKey
  const list = modelListUrl(type, endpoint)
  const entry = {
    name: name.trim() || local?.title || '',
    type,
    endpoint,
    model: model.trim() || undefined,
    ...(type === 'a1111' ? { strength } : {}),
  }
  const input = {
    profile: entry,
    secret: keep && !secret ? undefined : secret,
    stamp: prefs.stamp,
    old: old?.name,
  }
  function dirty() {
    mark(true)
    fail('')
    remove(false)
  }
  function clearTest() {
    status('')
    received([])
    dirty()
  }
  function changeType(key: string) {
    if (key === type) return
    const value = key as Protocol
    protocol(value)
    setAddress(endpoints[value].base)
    setFull(false)
    setModel('')
    setSecret('')
    clear(false)
    clearTest()
  }
  async function act(op: 'saveProvider' | 'removeProvider' | 'discover') {
    if (busy) return
    fail('')
    status('')
    if (op !== 'removeProvider') {
      if (!entry.name && op === 'saveProvider') {
        fail('请填写服务名称')
        return
      }
      if (!URL.canParse(endpoint)) {
        fail('请填写完整的服务地址')
        return
      }
      if (!local && type !== 'a1111' && !model.trim() && op === 'saveProvider') {
        fail('请选择或输入模型 ID')
        return
      }
    }
    working(true)
    try {
      const result = await rpc({
        op,
        input: op === 'removeProvider' ? { old: old!.name, stamp: prefs.stamp } : input,
      })
      if (op === 'discover') {
        received(result.models)
        status('读取到 ' + result.models.length + ' 个模型')
        openModels(true)
      } else {
        const removed = op === 'removeProvider'
        changed(result, removed ? result.profiles[0]?.name || '' : entry.name, removed)
      }
    } catch (e: any) {
      fail(e.message)
    } finally {
      working(false)
    }
  }
  const listModels = [...new Set([...models, ...(models.length ? [] : endpoints[type].models)])]
  return (
    <div className="provider-editor">
      <div className="editor-scroll" key={old?.name}>
        <fieldset disabled={busy || deleting}>
          <div className="service-name">
            <Server />
            <strong>{old ? '编辑服务' : '新服务'}</strong>
          </div>
          <label className="apmsu-field">
            <span>显示名称</span>
            <input
              value={name}
              maxLength={64}
              placeholder={local?.title || '例如 角色上色'}
              onChange={(e) => {
                rename(e.target.value)
                dirty()
              }}
            />
          </label>
          <ProviderSelect
            providers={choices}
            selectedProviderId={type}
            onSelect={changeType}
            isOpen={showTypes}
            setIsOpen={openTypes}
          />
          {local ? (
            <div className="tool-info">
              <strong className={prefs.installed.includes(type) ? 'connected' : ''}>
                {prefs.installed.includes(type) ? '已检测到 ' : '未找到 '}
                {local.command}
              </strong>
              <small>{local.hint}</small>
            </div>
          ) : (
            <>
              <div className="apmsu-field">
                <div className="setting-line">
                  <label>接口地址</label>
                  <div className="url-kind">
                    {[false, true].map((f) => (
                      <button
                        key={String(f)}
                        aria-pressed={f === full}
                        onClick={() => {
                          if (f === full) return
                          const suffix = endpoints[type].path
                          setAddress(
                            f
                              ? endpoint
                              : endpoint.endsWith(suffix)
                                ? endpoint.slice(0, -suffix.length)
                                : address,
                          )
                          setFull(f)
                          dirty()
                        }}
                      >
                        {f ? '完整端点' : '基础地址'}
                      </button>
                    ))}
                  </div>
                </div>
                <BaseUrlInput
                  provider={provider}
                  baseUrl={address}
                  onChange={(v) => {
                    if (resolveEndpoint(type, v, full) !== endpoint) setSecret('')
                    setAddress(v)
                    clearTest()
                  }}
                />
                {!full && endpoint && (
                  <code>
                    <ChevronRight />
                    {endpoint}
                  </code>
                )}
                {type === 'gemini' && full && <small>使用 {'{model}'} 作为模型占位符</small>}
              </div>
              <AuthInput
                provider={provider}
                apiKey={secret}
                onChange={(v) => {
                  setSecret(v)
                  clearTest()
                }}
              />
              <div className="setting-line key-hint">
                <small>
                  {keep && !secret
                    ? '已保存，留空保留原密钥。'
                    : '可留空。密钥明文保存在 ~/.pixopt/config.toml。'}
                </small>
                {same && old.hasKey && !secret && (
                  <button
                    className="text"
                    onClick={() => {
                      clear(!clearKey)
                      dirty()
                    }}
                  >
                    {clearKey ? '恢复' : '移除密钥'}
                  </button>
                )}
              </div>
            </>
          )}
          <div className="models-line">
            <ModelSelect
              provider={provider}
              models={listModels.map((id) => ({ name: id, id }))}
              selectedModelId={model}
              onSelect={(id) => {
                setModel(id)
                dirty()
              }}
              isOpen={showModels}
              setIsOpen={openModels}
            />
            {!local && (
              <button
                className="fetch"
                disabled={busy || !endpoint}
                title={'GET ' + list}
                onClick={() => act('discover')}
              >
                <RefreshCcw />
                读取模型
              </button>
            )}
          </div>
          {local && (
            <small>
              {type === 'gemini-api-cli' && model === 'gemini-nano-banana-3'
                ? '请求 1K 透明 PNG，每次只生成一张。'
                : '模型 ID 留空时使用 CLI 默认模型。'}
            </small>
          )}
          {note && (
            <small className="connected">
              <Check />
              {note}
            </small>
          )}
          {type === 'a1111' && (
            <>
              <div className="setting-line">
                <small>留空时用 WebUI 当前加载的模型。</small>
                {model && (
                  <button
                    onClick={() => {
                      setModel('')
                      dirty()
                    }}
                  >
                    清空
                  </button>
                )}
              </div>
              <label className="strength">
                <span>重绘强度</span>
                <b>{strength.toFixed(2)}</b>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={strength}
                  onChange={(e) => {
                    mix(+e.target.value)
                    dirty()
                  }}
                />
                <small>越小越贴近原图，越大改动越多。</small>
              </label>
            </>
          )}
        </fieldset>
      </div>
      {error && (
        <div role="alert" className="service-error">
          {error}
        </div>
      )}
      {deleting ? (
        <div className="settings-actions">
          <span>移除 {old?.name}？</span>
          <button disabled={busy} onClick={() => remove(false)}>
            取消
          </button>
          <button disabled={busy} className="outline-danger" onClick={() => act('removeProvider')}>
            确认移除
          </button>
        </div>
      ) : (
        <div className="settings-actions">
          {old && (
            <button disabled={busy} className="danger" onClick={() => remove(true)}>
              <Trash2 />
              移除服务
            </button>
          )}
          <div className="spacer" />
          {busy && <LoaderCircle className="spin" />}
          <button disabled={busy} onClick={exit}>
            取消
          </button>
          <button disabled={busy} className="primary" onClick={() => act('saveProvider')}>
            <Check />
            保存并选用
          </button>
        </div>
      )}
    </div>
  )
}
