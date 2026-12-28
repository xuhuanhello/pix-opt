// Adapted from tombcato/ai-selector, packages/react/src @ 206f90fb4cdfff17b540d7c978921f4abb35796f
// Copyright (c) 2026 tombcato, MIT. See plugins/pix-opt/licenses/ai-selector-MIT.txt.
// Local protocol definitions and private transport replace chat defaults, auto-fetch and browser storage.
import { useRef, useEffect, useState } from 'react'
import { ChevronDown, Eye, EyeOff, Check } from 'lucide-react'
type Provider = { id: string; name: string; baseUrl: string; needsApiKey: boolean }
type Model = { id: string; name: string }
const t = {
  providerLabel: '接口协议',
  selectProvider: '选择协议',
  modelLabel: '模型 ID',
  selectModel: '选择或输入模型 ID',
  searchModel: '搜索或输入模型 ID',
  useCustom: '使用',
  noModels: '可直接输入模型 ID',
  apiKeyLabel: 'API 密钥',
  apiKeyPlaceholder: '粘贴 API Key',
}
const SmartText = ({ text, placeholder }: { text: string; placeholder?: string }) => (
  <span className="select-text" title={text}>
    {text || placeholder}
  </span>
)
const ChevronIcon = ({ isOpen }: { isOpen: boolean }) => <ChevronDown className={isOpen ? 'up' : ''} />
interface ProviderSelectProps {
  providers: Provider[]
  selectedProviderId: string
  onSelect: (providerId: string) => void
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
  disabled?: boolean
}

export function ProviderSelect({
  providers,
  selectedProviderId,
  onSelect,
  isOpen,
  setIsOpen,
  disabled,
}: ProviderSelectProps) {
  const triggerRef = useRef<HTMLDivElement>(null)
  const [isNarrow, setIsNarrow] = useState(false)

  useEffect(() => {
    if (!triggerRef.current) return

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        // If container is narrower than ~350px, hide the URL
        setIsNarrow(entry.contentRect.width < 350)
      }
    })
    observer.observe(triggerRef.current)
    return () => observer.disconnect()
  }, [])

  const selectedProvider = providers.find((p) => p.id === selectedProviderId)

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [setIsOpen])

  return (
    <div
      className="apmsu-field"
      ref={triggerRef}
      onKeyDown={(e) => {
        if (isOpen && e.key === 'Escape') {
          e.preventDefault()
          setIsOpen(false)
        }
      }}
    >
      <label className="apmsu-label">{t.providerLabel}</label>
      <div className="selector-wrap">
        <button
          type="button"
          onClick={() => !disabled && setIsOpen(!isOpen)}
          disabled={disabled}
          aria-label="接口协议"
          aria-expanded={isOpen}
          className="apmsu-select-trigger"
        >
          {selectedProvider ? (
            <span className="option-name">
              <SmartText text={selectedProvider.name} />
            </span>
          ) : (
            <span className="apmsu-placeholder">{t.selectProvider}</span>
          )}
          <ChevronIcon isOpen={isOpen} />
        </button>

        <div className="apmsu-dropdown" hidden={!isOpen}>
          {providers.map((p: Provider) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onSelect(p.id)
                setIsOpen(false)
              }}
              className={`apmsu-dropdown-item rounded-sm ${selectedProviderId === p.id ? 'apmsu-dropdown-item-active' : ''}`}
            >
              <div className="option-name">
                {selectedProviderId === p.id && <Check />}
                <span>{p.name}</span>
              </div>
              {!isNarrow && <span className="option-base">{p.baseUrl.replace('https://', '')}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

interface ModelSelectProps {
  provider: Provider | null
  models: Model[]
  selectedModelId: string
  onSelect: (modelId: string, modelName?: string) => void
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void

  disabled?: boolean

  selectedModelName?: string
}

export function ModelSelect({
  provider,
  models,
  selectedModelId,
  onSelect,
  isOpen,
  setIsOpen,

  disabled,

  selectedModelName,
}: ModelSelectProps) {
  const triggerRef = useRef<HTMLDivElement>(null)
  const [modelSearch, setModelSearch] = useState('')
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen && searchInputRef.current) {
      searchInputRef.current?.focus()
    }
  }, [isOpen])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
        setModelSearch('')
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [setIsOpen])

  const filteredModels = models.filter(
    (m) =>
      m.name.toLowerCase().includes(modelSearch.toLowerCase()) ||
      m.id.toLowerCase().includes(modelSearch.toLowerCase()),
  )

  const activeModelName =
    models.find((m) => m.id === selectedModelId)?.name || selectedModelName || selectedModelId

  return (
    <div
      className="apmsu-field model-field"
      ref={triggerRef}
      onKeyDown={(e) => {
        if (isOpen && e.key === 'Escape') {
          e.preventDefault()
          setIsOpen(false)
          setModelSearch('')
        }
      }}
    >
      <label className="apmsu-label flex items-center justify-between">
        <span>{t.modelLabel}</span>
      </label>
      <div className="selector-wrap">
        <button
          type="button"
          onClick={() => !disabled && provider && setIsOpen(!isOpen)}
          disabled={disabled || !provider}
          aria-label="模型 ID"
          aria-expanded={isOpen}
          className="apmsu-select-trigger"
        >
          <SmartText text={activeModelName} placeholder={t.selectModel} />
          <ChevronIcon isOpen={isOpen} />
        </button>

        <div className="apmsu-dropdown" hidden={!isOpen}>
          <div className="apmsu-divider">
            <input
              ref={searchInputRef}
              type="text"
              value={modelSearch}
              onChange={(e) => setModelSearch(e.target.value)}
              aria-label={t.searchModel}
              placeholder={t.searchModel}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && modelSearch.trim()) {
                  e.preventDefault()
                  onSelect(modelSearch.trim())
                  setIsOpen(false)
                  setModelSearch('')
                }
              }}
              className="apmsu-select-trigger"
            />
          </div>
          <div className="model-options">
            {/* Custom model option */}
            {modelSearch && !filteredModels.some((m) => m.id === modelSearch) && (
              <button
                type="button"
                onClick={() => {
                  onSelect(modelSearch)
                  setIsOpen(false)
                  setModelSearch('')
                }}
                className="apmsu-dropdown-item custom-model"
              >
                <span>
                  {t.useCustom} {modelSearch}
                </span>
              </button>
            )}
            {filteredModels.map((m: Model) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  onSelect(m.id, m.name)
                  setIsOpen(false)
                  setModelSearch('')
                }}
                className={`apmsu-dropdown-item ${selectedModelId === m.id ? 'apmsu-dropdown-item-active' : ''}`}
              >
                <span>{m.name}</span>
              </button>
            ))}
            {filteredModels.length === 0 && !modelSearch && (
              <div className="apmsu-hint-text">{t.noModels}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
interface AuthInputProps {
  provider: Provider | null
  apiKey: string
  onChange: (value: string) => void

  disabled?: boolean
}

export function AuthInput({ provider, apiKey, onChange, disabled }: AuthInputProps) {
  const [isVisible, setIsVisible] = useState(false)

  if (!provider || !provider.needsApiKey) return null

  return (
    <div className="apmsu-field">
      <label className="apmsu-label">{t.apiKeyLabel}</label>
      <div className="selector-wrap">
        <input
          type={isVisible ? 'text' : 'password'}
          aria-label="API 密钥"
          autoComplete="new-password"
          spellCheck={false}
          value={apiKey}
          onChange={(e) => onChange(e.target.value)}

          placeholder={t.apiKeyPlaceholder}
          disabled={disabled}
          className="apmsu-input key"
        />
        <button
          type="button"
          aria-label={isVisible ? '隐藏密钥' : '显示密钥'}
          className="reveal"
          onClick={() => setIsVisible(!isVisible)}
        >
          {isVisible ? <EyeOff /> : <Eye />}
        </button>
      </div>
    </div>
  )
}

interface BaseUrlInputProps {
  provider: Provider | null
  baseUrl: string
  onChange: (value: string) => void
  disabled?: boolean
}

export function BaseUrlInput({ provider, baseUrl, onChange, disabled }: BaseUrlInputProps) {
  if (!provider) return null

  return (
    <input
      type="url"
      aria-label="接口地址"
      autoComplete="off"
      spellCheck={false}
      value={baseUrl}
      onChange={(e) => onChange(e.target.value)}
      placeholder={provider.baseUrl}
      disabled={disabled}
      className="apmsu-input apmsu-input-default"
    />
  )
}
