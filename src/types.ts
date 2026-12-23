/** 一条可复用的文本消息。用户消息可单独提问，也可以放进上下文。 */
export type ModelMessage = {
  /** user 表示用户输入，assistant 表示已收到的模型回答。 */
  readonly role: "user" | "assistant"
  /** 消息正文，至少包含一个非空白字符。 */
  readonly content: string
}

/** 本轮发送的完整文本上下文。应用负责保留历史并选择本轮要发送的内容。 */
export type ModelContext = {
  /** 对整段对话生效的指令。省略时不额外添加指令。 */
  readonly instruction?: string
  /** 按对话顺序排列的历史和本轮问题，最后一条必须来自用户。 */
  readonly messages: readonly ModelMessage[]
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

/** 可以在多个功能或会话中复用的模型实例，不保存对话历史。 */
export interface Model {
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
