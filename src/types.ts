/** 一条可复用的文本消息。用户消息可单独提问，也可以放进上下文。 */
export type ModelMessage = {
  /** user 表示用户输入，assistant 表示已收到的模型回答。 */
  readonly role: "user" | "assistant"
  /** 消息正文，至少包含一个非空白字符。 */
  readonly content: string
}

/** 提供给模型的工具说明。模型只会提出调用请求，由应用决定是否执行。 */
export type ToolDefinition = {
  /** 工具名，1 到 64 个字母、数字、下划线或连字符。同一次请求中不能重名。 */
  readonly name: string
  /** 告诉模型工具能做什么、何时使用。 */
  readonly description: string
  /** 描述参数的 JSON Schema，顶层 `type` 必须是 `object`。 */
  readonly parameters: Readonly<Record<string, unknown>>
}

/** 模型提出的一次工具调用。 */
export type ToolCall = {
  /** 服务生成的调用编号，不能为空白，在同一条消息内必须唯一。返回工具结果时使用此编号。 */
  readonly id: string
  /** 模型选择的工具名，可能不在提供的工具中，执行前应检查。 */
  readonly name: string
  /** JSON 格式的参数原文。模型可能生成无效的内容，执行前应解析并校验。 */
  readonly arguments: string
}

/** 模型请求调用工具的消息。需要和工具结果一起放进下一次请求。 */
export type ToolCallMessage = {
  /** 固定为 assistant，表示由模型发出。 */
  readonly role: "assistant"
  /** 模型在调用工具前输出的文本，可能为空。 */
  readonly content: string
  /** 至少包含一次调用。每次调用都需要在后面附上对应的结果。 */
  readonly toolCalls: readonly ToolCall[]
  /**
   * 服务返回的原始内容，可能包含推理数据。协议相同时，正文和调用列表必须与原始内容一致。
   * 修改正文、调用或更早的历史后，请移除此字段。否则原始数据可能失效，字段不一致时会在发送前报错。
   */
  readonly native?: {
    /** 产生这份内容的协议。 */
    readonly protocol: ModelConfig["protocol"]
    /** 协议特有的原始数据，格式不固定。 */
    readonly content: unknown
  }
}

/** 应用执行工具后返回给模型的结果。 */
export type ToolResultMessage = {
  /** 固定为 tool，表示工具结果。 */
  readonly role: "tool"
  /** 对应 ToolCall 的 id。 */
  readonly toolCallId: string
  /** 工具输出的文本，可以为空字符串。 */
  readonly content: string
  /** 设为 true 表示执行失败，模型可以据此调整参数或改用其他方法。省略时表示成功。 */
  readonly isError?: boolean
}

/** 可以放进上下文的消息，包含普通文本和工具往返。 */
export type ContextMessage = ModelMessage | ToolCallMessage | ToolResultMessage

/** 本轮发送的完整文本上下文。应用负责保留历史并选择本轮要发送的内容。 */
export type ModelContext = {
  /** 对整段对话生效的指令。省略时不额外添加指令。 */
  readonly instruction?: string
  /** 按对话顺序排列的历史和本轮问题，最后一条必须是用户消息或工具结果。 */
  readonly messages: readonly ContextMessage[]
}

/** 单条用户消息、包含历史的上下文，或原有的单轮请求。 */
export type ModelInput = ModelMessage | ModelContext | ModelRequest

/** 兼容早期的单轮调用。新代码可用 ModelMessage 或 ModelContext，通过模型实例或 GenerateOptions 指定预算。 */
export type ModelRequest = {
  /** 告诉模型如何回答，可留空。例如“只返回计算结果”。 */
  instruction: string
  /** 用户本次提交的问题或待处理的文本，至少要有一个非空白字符。 */
  question: string
  /** 本次生成允许使用的最大 token 数，必须是正的安全整数。 */
  maxOutputTokens: number
}

/** 从模型响应中提取的文本和结束原因。 */
export type ModelResult = {
  /** 模型已生成的文本。达到输出上限时，文本可能不完整，也可能为空。 */
  text: string
  /** `stop` 表示正常结束，`length` 表示达到输出上限。解析结构化数据前应先检查此值。 */
  finishReason: "stop" | "length"
}

/** 模型请求调用工具时的结果。只有提供了工具时才会返回。 */
export type ToolCallResult = {
  /** 模型在调用工具前输出的文本，可能为空。 */
  text: string
  /** 固定为 `tool_calls`，表示需要执行工具后继续请求。 */
  finishReason: "tool_calls"
  /** 模型的完整消息。把它和各次调用的结果依次追加到 messages，再发送下一次请求。 */
  message: ToolCallMessage
}

/** 服务端创建模型时指定的连接信息、协议和输出限制。 */
export type ModelConfig = {
  /**
   * 包含路径的完整请求地址。省略时使用对应协议的官方地址。
   * 只使用可信地址，远程服务须使用 HTTPS。本机调试可用 HTTP。
   */
  endpoint?: string
  /** 选择请求和响应格式。`chat`、`responses` 和 `messages` 分别对应 Chat Completions、Responses 和 Messages。 */
  protocol: "chat" | "responses" | "messages"
  /** 服务商提供的模型 ID，需支持所选协议。 */
  model: string
  /** 发往目标服务的 API 密钥，只在服务端配置。 */
  apiKey: string
  /** 按所选模型和服务的官方文档配置。省略时只校验正整数，实际限制由服务端执行。 */
  outputTokenLimits?: {
    /** 服务允许的最小预算，省略时按 1 校验。 */
    min?: number
    /** 服务允许的最大输出 token 数，与上下文窗口大小分开配置。 */
    max: number
  }
  /**
   * 旧版单次调用的最大输出 token 数，省略时按协议要求处理。
   * @deprecated 请改用 model.generate 的第二个参数。
   */
  maxOutputTokens?: number
  /**
   * 旧版单次调用的取消信号，省略时由底层发送函数控制时限。
   * @deprecated 请通过 model.generate 的第二个参数传入取消信号。
   */
  signal?: AbortSignal
}

/** 仅对当前请求生效的生成参数。 */
export type GenerateOptions = {
  /** 覆盖本轮的输出上限，单位为 token。省略时沿用实例的默认值。 */
  maxOutputTokens?: number
  /** 取消本次请求或设置超时。省略时由底层发送函数控制请求时限。 */
  signal?: AbortSignal
}

/** 提供工具时使用的生成参数。 */
export type ToolOptions = GenerateOptions & {
  /** 本次请求可用的工具。空数组表示不提供工具。 */
  readonly tools: readonly ToolDefinition[]
}

/** 可以在多个功能或会话中复用的模型实例，不保存对话历史。 */
export interface Model {
  /**
   * 发送一次可以调用工具的请求。只返回模型的调用请求，不会执行工具。
   *
   * @param input - 一条用户消息，或包含历史消息和工具结果的上下文。
   * @param options - 本次可用的工具、输出预算和取消信号。
   * @returns 回答，或 finishReason 为 `tool_calls` 的工具调用。达到输出上限时返回 `length`，未完成的调用会被丢弃。
   * @throws 服务返回非 2xx 状态码时抛出 ModelError。工具说明无效或响应格式不受支持时抛出其他错误。
   */
  generate(input: ModelInput, options: ToolOptions): Promise<ModelResult | ToolCallResult>

  /**
   * 发送一次非流式文本请求。
   *
   * @param input - 一条用户消息，或包含指令、历史消息和本轮问题的上下文。
   * @param options - 本轮的输出预算和取消信号。Messages 需要在实例或请求中指定预算。
   * @returns 回答和结束原因。达到输出上限时 finishReason 为 length，正文可能不完整。
   * @throws 服务返回非 2xx 状态码时抛出 ModelError。输入或预算无效、网络中断、模型拒答或响应格式不受支持时抛出其他错误。
   */
  generate(input: ModelInput, options?: GenerateOptions): Promise<ModelResult>
}

/** createModel 返回的模型，可以为不同任务分别设置默认输出上限。 */
export interface ConfigurableModel extends Model {
  /**
   * 返回使用指定输出上限的新实例。原实例不变，调用此方法不会发送请求。
   *
   * @param tokens - 每次生成允许使用的最大 token 数，必须是正的安全整数。
   * @returns 复用原模型连接配置的新实例。单次调用指定的预算优先于实例默认值。
   * @throws 数值无效或超出 outputTokenLimits 时立即抛出错误。
   *
   * @example
   * ```ts
   * const chatModel = model.maxOutputTokens(1024)
   * const reply = await chatModel.generate(input)
   * ```
   */
  maxOutputTokens(tokens: number): ConfigurableModel
}
