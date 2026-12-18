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

/** 兼容早期的单轮调用。新代码可用 ModelMessage 或 ModelContext，把预算放在 ModelConfig。 */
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

/** 服务端调用模型所需的协议、连接信息和取消信号。 */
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
  /** 本次调用的输出预算，单位为 token。Messages 必填，其他协议省略时由服务决定。 */
  maxOutputTokens?: number
  /** 按所选模型和服务的官方文档配置。省略时只校验正整数，实际限制由服务端执行。 */
  outputTokenLimits?: {
    /** 服务允许的最小预算，省略时按 1 校验。 */
    min?: number
    /** 服务允许的最大输出 token 数，与上下文窗口大小分开配置。 */
    max: number
  }
  /** 用于取消请求或设置超时。省略时由底层发送函数控制请求时限。 */
  signal?: AbortSignal
}
