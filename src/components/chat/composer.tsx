"use client"

import { ArrowUp, Briefcase, Columns2, Key, Loader2, Mic, MicOff, Rocket, Sun } from "lucide-react"
import { Textarea } from "../ui/textarea"
import { ModelSelector } from "./model-selector"
import { PillButton } from "../pill-button"
import { MessageCounter } from "./message-counter"
import { useEffect, useRef, useCallback, useState } from "react"
import { cn } from "@/lib/utils"
import { getModelsForKeys } from "@/lib/models"
import type { APIKeys } from "@/lib/api-keys"
import { buildAutomationPrompt } from "@/lib/automations"

interface SpeechRecognitionResultEvent {
    results: ArrayLike<ArrayLike<{ transcript: string }>>
}

interface BrowserSpeechRecognition {
    lang: string
    interimResults: boolean
    continuous: boolean
    onresult: ((event: SpeechRecognitionResultEvent) => void) | null
    onerror: (() => void) | null
    onend: (() => void) | null
    start: () => void
    stop: () => void
}

interface ComposerProps {
    input: string
    inputRef: React.RefObject<HTMLTextAreaElement | null>
    isMessageLimitReached: boolean
    isLoading?: boolean
    setInput: (value: string) => void
    handleSubmit: (value: string) => void
    maxUserMessagesPerChat: number
    model: string
    setModel: (value: string) => void
    versusMode: boolean
    setVersusMode: (value: boolean) => void
    versusModel: string
    setVersusModel: (value: string) => void
    keys: APIKeys
    openModal: () => void
    userMessageCount: number
}

export function Composer({
    input,
    inputRef,
    isMessageLimitReached,
    isLoading = false,
    setInput,
    handleSubmit,
    maxUserMessagesPerChat,
    model,
    setModel,
    versusMode,
    setVersusMode,
    versusModel,
    setVersusModel,
    keys,
    openModal,
    userMessageCount,
}: ComposerProps) {
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
    const [isListening, setIsListening] = useState(false)

    const availableModels = getModelsForKeys(keys).filter((m) => !m.disabled)

    const adjustTextareaHeight = useCallback(() => {
        const textarea = textareaRef.current || inputRef?.current
        if (textarea) {
            textarea.style.height = 'auto'
            const scrollHeight = textarea.scrollHeight
            const maxHeight = 144
            textarea.style.height = `${Math.min(scrollHeight, maxHeight)}px`
        }
    }, [inputRef])

    useEffect(() => {
        adjustTextareaHeight()
    }, [input, adjustTextareaHeight])

    useEffect(() => {
        if (inputRef && textareaRef.current) {
            inputRef.current = textareaRef.current
        }
    }, [inputRef])

    useEffect(() => {
        return () => {
            recognitionRef.current?.stop()
        }
    }, [])

    const toggleVoiceInput = () => {
        if (isListening) {
            recognitionRef.current?.stop()
            setIsListening(false)
            return
        }

        const speechCtor =
            (window as unknown as Record<string, new () => BrowserSpeechRecognition>).SpeechRecognition ||
            (window as unknown as Record<string, new () => BrowserSpeechRecognition>).webkitSpeechRecognition

        if (!speechCtor) {
            return
        }

        const recognition = new speechCtor()
        recognition.lang = 'en-US'
        recognition.interimResults = false
        recognition.continuous = false

        recognition.onresult = (event) => {
            const transcript = Array.from(event.results)
                .map((result) => result[0]?.transcript || '')
                .join(' ')
                .trim()
            if (transcript) {
                setInput(input ? `${input.trim()} ${transcript}` : transcript)
            }
        }
        recognition.onerror = () => setIsListening(false)
        recognition.onend = () => setIsListening(false)

        recognitionRef.current = recognition
        setIsListening(true)
        recognition.start()
    }

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault()
            if (!isLoading && !isMessageLimitReached && input.trim()) {
                handleSubmit(input)
            }
        }
    }

    const handleSend = () => {
        if (!isLoading && !isMessageLimitReached && input.trim()) {
            handleSubmit(input)
        }
    }

    const isDisabled = isMessageLimitReached || isLoading

    return (
        <div className="sticky bottom-0 z-10 pt-2 sm:pt-6 pb-2 sm:pb-4">
            <div className="relative w-full">
                {/* Glow effect */}
                <div className="hidden sm:block absolute -inset-1 bg-gradient-to-r from-red-500/20 via-rose-500/15 to-red-500/20 rounded-3xl blur-xl opacity-50" />

                {/* Main container */}
                <div className="relative w-full rounded-2xl border border-white/10 bg-[#120d0d]/95 backdrop-blur-2xl shadow-2xl overflow-hidden">
                    {/* Versus banner when active */}
                    {versusMode && (
                        <div className="px-3 sm:px-5 py-2 sm:py-2.5 bg-red-500/[0.08] border-b border-red-500/20 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 text-red-200">
                                <Columns2 className="h-3.5 w-3.5 text-red-400" />
                                <span className="font-medium">Versus Mode</span>
                                <span className="hidden sm:inline text-zinc-400">Side-by-Side Compare</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <span className="text-zinc-400">against:</span>
                                <select
                                    aria-label="Comparison model"
                                    value={versusModel}
                                    onChange={(e) => setVersusModel(e.target.value)}
                                    disabled={isLoading}
                                    className="max-w-[165px] sm:max-w-none rounded-lg bg-[#0b0909] border border-white/15 px-2 py-1 text-xs text-white focus:outline-none focus:border-red-500/50"
                                >
                                    {availableModels.map((m) => (
                                        <option key={m.id} value={m.id}>
                                            {m.name}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                    )}

                    {/* Input area */}
                    <div className="flex items-end gap-2 p-3 sm:p-5">
                        <Textarea
                            ref={textareaRef}
                            value={input}
                            onChange={(e) => {
                                if (!isDisabled) {
                                    setInput(e.target.value)
                                }
                            }}
                            onKeyDown={handleKeyDown}
                            placeholder={
                                isMessageLimitReached
                                    ? `Message limit reached`
                                    : isLoading
                                        ? "Processing..."
                                        : isListening
                                            ? "Listening... speak your command"
                                            : "Message Rage AI, paste a URL / YouTube link..."
                            }
                            aria-label="Message"
                            disabled={isDisabled}
                            className={cn(
                                "flex-1 min-h-[42px] sm:min-h-[48px] resize-none border-0 bg-transparent text-white text-sm sm:text-[15px] placeholder:text-gray-500 focus-visible:ring-0 disabled:opacity-50 disabled:cursor-not-allowed",
                                "scrollbar-thin scrollbar-thumb-white/10 scrollbar-track-transparent"
                            )}
                            style={{
                                height: '44px',
                                maxHeight: '160px',
                                overflowY: input.split('\n').length > 6 ? 'auto' : 'hidden'
                            }}
                        />

                        <button
                            type="button"
                            aria-label={isListening ? "Stop voice input" : "Start voice input"}
                            title={isListening ? "Stop listening" : "Voice command"}
                            onClick={toggleVoiceInput}
                            disabled={isDisabled}
                            className={cn(
                                "flex h-10 w-10 sm:h-12 sm:w-11 shrink-0 items-center justify-center rounded-xl border transition-all cursor-pointer",
                                isListening
                                    ? "border-red-500 bg-red-500/20 text-red-300 animate-pulse"
                                    : "border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white hover:border-red-500/35"
                            )}
                        >
                            {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                        </button>

                        <button
                            aria-label="Send message"
                            onClick={handleSend}
                            disabled={isDisabled || !input.trim()}
                            className={cn(
                                "relative flex h-10 w-10 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl transition-all duration-200",
                                !isDisabled && input.trim()
                                    ? "bg-[#dc2626] text-white hover:bg-[#b91c1c] shadow-lg shadow-red-950/50 hover:scale-105 cursor-pointer"
                                    : "bg-white/5 text-zinc-600 cursor-not-allowed"
                            )}
                        >
                            {isLoading ? (
                                <Loader2 className="h-4 w-4 sm:h-5 sm:w-5 animate-spin" />
                            ) : (
                                <ArrowUp className="h-4 w-4 sm:h-5 sm:w-5" />
                            )}
                        </button>
                    </div>

                    {/* Controls bar */}
                    <div className="px-3 sm:px-5 pb-3 sm:pb-4 flex flex-wrap items-center gap-1.5 sm:gap-2 border-t border-white/5 pt-2.5 sm:pt-4">
                        <ModelSelector
                            model={model}
                            onChange={setModel}
                            keys={keys}
                            disabled={isLoading}
                        />

                        <PillButton
                            active={versusMode}
                            onClick={() => setVersusMode(!versusMode)}
                            icon={Columns2}
                            label="Versus"
                            disabled={isLoading || availableModels.length < 2}
                        />

                        <PillButton
                            active={false}
                            onClick={() =>
                                handleSubmit(
                                    buildAutomationPrompt("morning-autopilot", {
                                        watchedRepos: keys.github?.watchedRepos,
                                    })
                                )
                            }
                            icon={Sun}
                            label="Briefing"
                            disabled={isDisabled}
                        />

                        <PillButton
                            active={Boolean(keys.resume?.text?.trim())}
                            onClick={() => {
                                if (!keys.resume?.text?.trim()) {
                                    openModal()
                                    return
                                }
                                handleSubmit(
                                    buildAutomationPrompt("job-hunter", {
                                        targetRole: keys.resume?.targetRole,
                                        targetBoards: keys.autopilot?.targetBoards,
                                    })
                                )
                            }}
                            icon={Briefcase}
                            label="Job Hunter"
                            disabled={isDisabled}
                        />

                        <PillButton
                            active={Boolean(keys.github?.defaultRepo?.trim())}
                            onClick={() => {
                                if (!keys.github?.defaultRepo?.trim()) {
                                    openModal()
                                    return
                                }
                                handleSubmit(
                                    buildAutomationPrompt("ship-distribute", {
                                        defaultRepo: keys.github?.defaultRepo,
                                    })
                                )
                            }}
                            icon={Rocket}
                            label="Ship Update"
                            disabled={isDisabled}
                        />

                        <PillButton
                            active={true}
                            onClick={openModal}
                            icon={Key}
                            label="Keys & Resume"
                            disabled={isLoading}
                        />

                        <MessageCounter
                            userMessageCount={userMessageCount}
                            maxUserMessagesPerChat={maxUserMessagesPerChat}
                            isMessageLimitReached={isMessageLimitReached}
                        />

                        <div className="flex-1" />

                        <span className="hidden sm:inline text-[11px] text-gray-600 font-medium">
                            {isLoading ? "⚡ Streaming..." : "↵ Send • ⇧↵ New line"}
                        </span>
                    </div>
                </div>
            </div>
        </div>
    )
}
