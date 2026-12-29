export type GitErrorCode =
  | 'NOT_A_REPO'
  | 'UNCOMMITTED_CHANGES'
  | 'MERGE_CONFLICT'
  | 'AUTH_FAILED'
  | 'NETWORK_ERROR'
  | 'NON_FAST_FORWARD'
  | 'NO_UPSTREAM'
  | 'BRANCH_NOT_MERGED'
  | 'BRANCH_EXISTS'
  | 'LOCK_FAILED'
  | 'HOOK_FAILED'
  | 'PATCH_FAILED'
  | 'NOTHING_TO_COMMIT'
  | 'FS_CONFLICT'
  | 'FS_NOT_FOUND'
  | 'FS_TRASH_FAILED'
  | 'FS_UNSUPPORTED_ENCODING'
  | 'SUBMODULE_DIRTY_DISCARD'
  | 'UNKNOWN'

export interface FriendlyGitError {
  code: GitErrorCode
  titleZh: string
  titleEn: string
  hintZh: string
  hintEn: string
  rawMessage: string
  command?: string
}

type LocalizedErrorText = Pick<FriendlyGitError, 'titleZh' | 'titleEn' | 'hintZh' | 'hintEn'>

/** `AI_ERROR:<code>:<detail>` thrown by the main-process AI service; `{detail}` is substituted */
const AI_ERROR_TEXT: Record<string, LocalizedErrorText> = {
  ACP_ASSISTANT_ONLY: {
    titleZh: "ACP 仅用于 AI 助手", titleEn: "ACP is available only in AI Assistant",
    hintZh: "请在 AI 助手中选择该 Agent，或为当前功能指定其他模型。",
    hintEn: "Select this agent in AI Assistant, or assign another model to this feature."
  },
  ACP_COMMAND_NOT_FOUND: {
    titleZh: "找不到 ACP 启动命令", titleEn: "ACP executable not found",
    hintZh: "请检查工具安装和 PATH，或填写可执行文件的绝对路径。",
    hintEn: "Check the installation and PATH, or enter the absolute executable path."
  },
  ACP_INVALID_CONFIG: {
    titleZh: "ACP 启动配置无效", titleEn: "Invalid ACP launch configuration",
    hintZh: "请检查命令、参数和环境变量。Windows 批处理参数不支持 Shell 控制字符。",
    hintEn: "Check the command, arguments, and environment. Windows batch arguments cannot contain shell control characters."
  },
  ACP_INIT_TIMEOUT: {
    titleZh: "ACP 握手超时", titleEn: "ACP handshake timed out",
    hintZh: "请在终端检查 Agent 是否可启动，以及是否在等待交互登录。",
    hintEn: "Check in a terminal whether the agent starts or is waiting for sign-in."
  },
  ACP_PROTOCOL_VERSION: {
    titleZh: "ACP 协议版本不兼容", titleEn: "Incompatible ACP protocol version",
    hintZh: "Agent 返回了协议版本 {detail}。请使用支持 ACP v1 的工具。",
    hintEn: "The agent returned protocol version {detail}. Use an agent that supports ACP v1."
  },
  ACP_INIT_FAILED: {
    titleZh: "ACP 握手失败", titleEn: "ACP handshake failed",
    hintZh: "请确认启动命令会通过标准输入输出提供 ACP 服务。{detail}",
    hintEn: "Verify that the command serves ACP over standard input and output. {detail}"
  },
  ACP_AUTH_REQUIRED: {
    titleZh: "本地 Agent 需要登录", titleEn: "Local agent requires sign-in",
    hintZh: "请先在终端打开原工具，完成登录并检查订阅状态。",
    hintEn: "Open the original tool in a terminal to sign in and check your subscription."
  },
  ACP_PROCESS_EXITED: {
    titleZh: "ACP 进程已退出", titleEn: "ACP process exited",
    hintZh: "请检查本地 Agent 的启动方式。重试时会重新连接。{detail}",
    hintEn: "Check the local agent’s launch settings. Retrying opens a new connection. {detail}"
  },
  ACP_REQUEST_FAILED: {
    titleZh: "ACP 请求失败", titleEn: "ACP request failed",
    hintZh: "请检查本地 Agent 的状态。{detail}",
    hintEn: "Check the local agent’s status. {detail}"
  },
  ACP_BUSY: {
    titleZh: "ACP Agent 正在处理请求", titleEn: "ACP agent is busy",
    hintZh: "请等待当前对话结束，或先停止生成。",
    hintEn: "Wait for the current turn to finish, or stop it first."
  },
  ACP_PERMISSION_INVALID: {
    titleZh: "ACP 审批请求已失效", titleEn: "ACP permission request is no longer valid",
    hintZh: "请查看当前等待审批的请求。",
    hintEn: "Review the currently pending request."
  },
  DISABLED: {
    titleZh: 'AI 功能未开启',
    titleEn: 'AI features are turned off',
    hintZh: '请在「设置 → AI 助手」中开启 AI 功能并配置模型。',
    hintEn: 'Turn on AI features and add a model in Settings → AI Assistant.'
  },
  NO_PROVIDER: {
    titleZh: '未配置 AI 模型',
    titleEn: 'No AI model configured',
    hintZh: '请在「设置 → AI 助手」中添加模型并设为默认。',
    hintEn: 'Add a model in Settings → AI Assistant and set it as the default.'
  },
  NO_MODEL: {
    titleZh: '模型名称为空',
    titleEn: 'Model name is empty',
    hintZh: '「{detail}」还没有填写模型名称。',
    hintEn: '"{detail}" has no model name yet.'
  },
  MODEL_UNAVAILABLE: {
    titleZh: '所选模型不可用',
    titleEn: 'The selected model is unavailable',
    hintZh: '请从供应商提供的列表重新选择可用模型。{detail}',
    hintEn: 'Select an available model from the provider’s list. {detail}'
  },
  REASONING_UNAVAILABLE: {
    titleZh: '所选思考等级不可用',
    titleEn: 'The selected reasoning effort is unavailable',
    hintZh: '请刷新模型列表，重新选择思考等级。{detail}',
    hintEn: 'Refresh the model list and select an available reasoning effort. {detail}'
  },
  NO_BASE_URL: {
    titleZh: '缺少接口地址',
    titleEn: 'Base URL is missing',
    hintZh: '「{detail}」是 OpenAI 兼容服务，需要填写 Base URL。',
    hintEn: '"{detail}" is an OpenAI-compatible service and needs a Base URL.'
  },
  NO_API_KEY: {
    titleZh: '未设置 API Key',
    titleEn: 'API key not set',
    hintZh: '请在「设置 → AI 助手」中为「{detail}」保存 API Key。',
    hintEn: 'Save an API key for "{detail}" in Settings → AI Assistant.'
  },
  REPO_DISABLED: {
    titleZh: '当前仓库已禁用 AI',
    titleEn: 'AI is disabled for this repository',
    hintZh: '该仓库的内容不会发送给模型，可在「设置 → AI 助手」中重新启用。',
    hintEn: 'Content of this repository is never sent to a model. Re-enable it in Settings → AI Assistant.'
  },
  NO_STAGED: {
    titleZh: '暂存区为空',
    titleEn: 'Nothing is staged',
    hintZh: '请先暂存要提交的改动，再生成提交信息。',
    hintEn: 'Stage the changes you want to commit before generating a message.'
  },
  ENCRYPTION_UNAVAILABLE: {
    titleZh: '系统加密不可用',
    titleEn: 'System encryption unavailable',
    hintZh: '无法使用系统钥匙串加密 API Key，因此未保存。',
    hintEn: 'The API key could not be encrypted with the system keychain, so it was not saved.'
  },
  AUTH: {
    titleZh: 'AI 服务认证失败',
    titleEn: 'AI service rejected the credentials',
    hintZh: '请检查 API Key 是否正确、是否有该模型的访问权限。{detail}',
    hintEn: 'Check the API key and that it has access to this model. {detail}'
  },
  NOT_FOUND: {
    titleZh: '模型或接口不存在',
    titleEn: 'Model or endpoint not found',
    hintZh: '请检查模型名称和 Base URL。{detail}',
    hintEn: 'Check the model name and Base URL. {detail}'
  },
  RATE_LIMIT: {
    titleZh: 'AI 请求受限',
    titleEn: 'AI request was rate limited',
    hintZh: '请求过于频繁或账户额度不足，请稍后重试。{detail}',
    hintEn: 'Too many requests or insufficient quota. Retry later. {detail}'
  },
  EMPTY: {
    titleZh: '模型没有返回内容',
    titleEn: 'The model returned nothing',
    hintZh: '可以重试一次，或换一个模型。',
    hintEn: 'Try again or switch to another model.'
  },
  CONTEXT_LIMIT: {
    titleZh: '请求超过模型上下文上限',
    titleEn: 'The request exceeds the model context limit',
    hintZh: '请缩短本轮问题或附件，或者选择上下文更大的模型。',
    hintEn: 'Shorten this question or its attachments, or choose a model with a larger context window.'
  },
  EMPTY_AFTER_TOOLS: {
    titleZh: '模型未能输出最终总结',
    titleEn: 'The model did not produce a final summary',
    hintZh: '已完成多轮仓库检查，但模型未能生成回复，请重试或换一个模型。',
    hintEn: 'Multiple inspection rounds finished, but the model returned no answer. Try again or switch models.'
  },
  STREAM_INTERRUPTED: {
    titleZh: '上游回复流提前中断',
    titleEn: 'Model stream interrupted',
    hintZh: '模型服务或代理网关在输出结束前断开了连接。请重试，或检查本地网关/代理的超时设置。',
    hintEn: 'The model service or gateway closed the stream before finishing. Retry or check gateway timeout settings.'
  },
  OUTPUT_LENGTH_LIMIT: {
    titleZh: '思考或输出达到长度上限',
    titleEn: 'Output length limit reached',
    hintZh: '模型在生成最终正文前耗尽了输出预算。请降低思考程度，或缩小问题范围后重试。',
    hintEn: 'The model exhausted its output budget before producing a final answer. Lower reasoning effort or retry with a narrower prompt.'
  },
  CONTENT_FILTER: {
    titleZh: '回复被安全策略拦截',
    titleEn: 'Response blocked by safety filter',
    hintZh: '模型服务商触发了内容过滤策略，未能返回正文。请调整提问内容或换用其他模型。',
    hintEn: 'The provider stopped output due to a content filter. Adjust the prompt or switch models.'
  },
  TIMEOUT: {
    titleZh: 'AI 生成超时',
    titleEn: 'AI generation timed out',
    hintZh: '模型长时间没有返回新内容，请重试或切换模型。',
    hintEn: 'The model stopped making progress. Try again or switch models.'
  },
  REQUEST_FAILED: {
    titleZh: 'AI 请求失败',
    titleEn: 'AI request failed',
    hintZh: '{detail}',
    hintEn: '{detail}'
  }
}

export function classifyGitError(rawMessage: string, command?: string): FriendlyGitError {
  const lower = rawMessage.toLowerCase()

  if (rawMessage.startsWith('CLONE_PARENT_FAILED:')) {
    const detail = rawMessage.slice('CLONE_PARENT_FAILED:'.length).trim()
    return {
      code: 'UNKNOWN',
      titleZh: '无法准备克隆的父目录',
      titleEn: 'Could not prepare the clone parent directory',
      hintZh: `请选择可写入的文件夹。 ${detail}`,
      hintEn: `Select a writable folder. ${detail}`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('DIFF_STALE:')) {
    return {
      code: 'PATCH_FAILED',
      titleZh: '差异内容已过期，操作已中止',
      titleEn: 'Diff is stale; operation aborted',
      hintZh: '文件或暂存区已被外部修改，已自动阻止应用旧补丁。请刷新差异后重新选择代码块或行。',
      hintEn: 'The file or index changed since this diff was loaded. Refresh and reselect lines.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('PATCH_IGNORE_WS:')) {
    return {
      code: 'PATCH_FAILED',
      titleZh: '忽略空白符模式下不支持局部操作',
      titleEn: 'Partial staging is disabled while ignoring whitespace',
      hintZh: '请关闭“忽略空白符”后再暂存、取消暂存或丢弃单个代码块或行。',
      hintEn: 'Turn off Ignore Whitespace before staging, unstaging, or discarding hunks or lines.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('PATH_ESCAPE:')) {
    const detail = rawMessage.slice('PATH_ESCAPE:'.length).trim()
    return {
      code: 'UNKNOWN',
      titleZh: '目标路径超出仓库安全边界，操作已拒绝',
      titleEn: 'Path escapes repository boundary; action blocked',
      hintZh: detail || '仅允许操作仓库根目录内且非 .git 内部的文件。',
      hintEn: detail || 'Only paths inside the repository root (outside .git) are allowed.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FS_TRASH_FAILED:')) {
    const rest = rawMessage.slice('FS_TRASH_FAILED:'.length)
    const isDir = rest.startsWith('dir:')
    const detail = (isDir || rest.startsWith('file:') ? rest.slice(rest.indexOf(':') + 1) : rest).trim()
    return {
      code: 'FS_TRASH_FAILED',
      titleZh: isDir ? '无法将文件夹移入系统回收站' : '无法将文件移入系统回收站',
      titleEn: isDir ? 'Could not move folder to Trash' : 'Could not move file to Trash',
      hintZh: `为防止不可逆误删，已中止操作。请检查${isDir ? '文件夹内是否有文件' : '文件是否'}被占用，或当前磁盘是否支持并启用了回收站。${detail ? `详情：${detail}` : ''}`,
      hintEn: `Operation aborted instead of permanently deleting the ${isDir ? 'folder' : 'file'}. Check if ${isDir ? 'any file inside is' : 'it is'} in use or if Trash is enabled for this drive. ${detail}`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('TRASH_FAILED:')) {
    const detail = rawMessage.slice('TRASH_FAILED:'.length).trim()
    return {
      code: 'UNKNOWN',
      titleZh: '无法将未跟踪文件移入系统回收站',
      titleEn: 'Could not move untracked file to Trash',
      hintZh: `为防止不可逆误删，已中止操作且未永久删除文件。${detail ? `详情：${detail}` : ''}`,
      hintEn: `Operation aborted instead of permanently deleting the file. ${detail}`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('UNTRACKED_STATE_CHANGED:')) {
    const detail = rawMessage.slice('UNTRACKED_STATE_CHANGED:'.length).trim()
    return {
      code: 'UNCOMMITTED_CHANGES',
      titleZh: '文件状态已变化，删除已中止',
      titleEn: 'File status changed; deletion aborted',
      hintZh: `目标 ${detail} 不再是未跟踪文件（可能已被暂存或跟踪），请刷新列表后再操作。`,
      hintEn: `${detail} is no longer untracked. Refresh the changes list and try again.`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('BRANCH_NOT_FOUND:')) {
    const detail = rawMessage.slice('BRANCH_NOT_FOUND:'.length).trim()
    return {
      code: 'UNKNOWN',
      titleZh: `本地分支「${detail}」不存在`,
      titleEn: `Local branch "${detail}" not found`,
      hintZh: '为避免误恢复同名文件，已拦截切换操作。请刷新分支列表后重试。',
      hintEn: 'Switch aborted to avoid accidentally restoring a same-named file. Refresh refs and retry.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('REMOTE_BRANCH_CONFLICT:')) {
    const detail = rawMessage.slice('REMOTE_BRANCH_CONFLICT:'.length).trim()
    return {
      code: 'BRANCH_EXISTS',
      titleZh: '本地已存在跟踪其他远端的同名分支',
      titleEn: 'Local branch tracks a different remote',
      hintZh: detail,
      hintEn: detail,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('SHALLOW_ROOT_UNDO:')) {
    return {
      code: 'UNKNOWN',
      titleZh: '浅克隆仓库无法撤回边界提交',
      titleEn: 'Cannot undo boundary commit in a shallow clone',
      hintZh: '当前仓库为浅克隆，无法确认该提交是否为真正的首次提交。为避免误删当前分支，操作已拒绝。',
      hintEn: 'This shallow clone hides parent history, so undoing this commit is blocked to protect the branch.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('UNDO_DETACHED:')) {
    return {
      code: 'UNKNOWN',
      titleZh: '分离 HEAD 状态下无法撤回提交',
      titleEn: 'Undo requires an active branch',
      hintZh: '请切换到要撤回提交的本地分支。',
      hintEn: 'Switch to the local branch whose commits you want to undo.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('NOT_ANCESTOR:')) {
    return {
      code: 'UNKNOWN',
      titleZh: '目标提交不在当前分支的第一父提交链上',
      titleEn: 'Selected commit is outside the branch’s first-parent chain',
      hintZh: '如需移动到其他历史提交，请使用“重置当前分支”。',
      hintEn: 'Use Reset to move the branch to another commit.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('HEAD_CHANGED:')) {
    return {
      code: 'UNCOMMITTED_CHANGES',
      titleZh: 'HEAD 已被外部修改，操作已中止',
      titleEn: 'HEAD changed externally; operation aborted',
      hintZh: '确认期间当前分支的最新提交发生变化，请刷新历史后重新执行。',
      hintEn: 'The current branch HEAD moved since you initiated this action. Refresh and retry.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('WORKFLOW_IN_PROGRESS:')) {
    const detail = rawMessage.slice('WORKFLOW_IN_PROGRESS:'.length).trim()
    return {
      code: 'MERGE_CONFLICT',
      titleZh: '当前存在未完成的 Git 流程',
      titleEn: 'A Git workflow is already in progress',
      hintZh: detail || '请先完成或中止当前的合并、变基、拣选或撤销操作后再试。',
      hintEn: detail || 'Finish or abort the active merge, rebase, cherry-pick, or revert first.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('CONFLICTS_REMAIN:')) {
    return {
      code: 'MERGE_CONFLICT',
      titleZh: '仍有未解决的冲突文件',
      titleEn: 'Unresolved conflicts remain',
      hintZh: '请先解决全部冲突并暂存，再点击继续操作。',
      hintEn: 'Resolve and stage all conflicted files before continuing.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('MERGE_COMMIT_NEEDS_MAINLINE:')) {
    return {
      code: 'UNKNOWN',
      titleZh: '合并提交需要指定主线父提交',
      titleEn: 'Merge commit requires a mainline parent',
      hintZh: '这是一个包含多个父提交的合并提交，请明确指定要保留的主线父编号（-m 1 或 -m 2）后再执行。',
      hintEn: 'This commit has multiple parents. Specify a mainline parent (-m 1 or -m 2) to proceed.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('REMOTE_REQUIRED:')) {
    return {
      code: 'NO_UPSTREAM',
      titleZh: '请先选择要推送的目标远端',
      titleEn: 'Select a target remote to push to',
      hintZh: '当前分支尚未关联上游分支，且仓库存在多个远程仓库（不含 origin）。',
      hintEn: 'This branch has no upstream and multiple remotes exist without an origin remote.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('OUTPUT_TRUNCATED:')) {
    const detail = rawMessage.slice('OUTPUT_TRUNCATED:'.length).trim()
    return {
      code: 'UNKNOWN',
      titleZh: 'Git 输出超出安全上限，已拒绝解析',
      titleEn: 'Git output exceeded safety limit',
      hintZh: detail || '数据量过大导致输出被截断，为防止误解析已中止当前操作。',
      hintEn: detail || 'Output was truncated; aborting to avoid acting on incomplete data.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('GIT_TIMEOUT:')) {
    const rest = rawMessage.slice('GIT_TIMEOUT:'.length)
    if (rest.startsWith('network:inactivity:')) {
      return {
        code: 'NETWORK_ERROR',
        titleZh: 'Git 网络操作长时间无响应，已自动终止',
        titleEn: 'Git network operation timed out due to inactivity',
        hintZh: '在空闲超时期间未收到任何远端输出或进度，请检查网络连接、代理或 SSH/凭据弹窗后重试。',
        hintEn: 'No output or progress was received before the inactivity timeout. Check network, proxy, or credentials and retry.',
        rawMessage,
        command
      }
    }
    if (rest.startsWith('local:inactivity:')) {
      return {
        code: 'NETWORK_ERROR',
        titleZh: '本地 Git 进程或钩子长时间无输出，已自动终止',
        titleEn: 'Local Git command or hook timed out due to inactivity',
        hintZh: '子进程树已清理。请检查 pre-commit / commit-msg 等钩子脚本是否卡在交互输入或死锁状态。',
        hintEn: 'The process tree was terminated. Check whether a Git hook is waiting for interactive input or stuck.',
        rawMessage,
        command
      }
    }
    if (rest.startsWith('ceiling:')) {
      return {
        code: 'NETWORK_ERROR',
        titleZh: 'Git 命令超过最大安全执行时长，已自动终止',
        titleEn: 'Git command exceeded the maximum safety runtime limit',
        hintZh: '命令持续运行时间过长已中止并回收进程树，请检查钩子是否存在死循环或在外部终端手动执行。',
        hintEn: 'The command ran past the maximum allowed duration and was terminated. Check for runaway hooks or run it in an external terminal.',
        rawMessage,
        command
      }
    }
    return {
      code: 'NETWORK_ERROR',
      titleZh: 'Git 命令执行超时',
      titleEn: 'Git command timed out',
      hintZh: '操作等待时间过长已自动终止，请检查网络、SSH/凭据弹窗或仓库状态后重试。',
      hintEn: 'The command took too long and was terminated. Check network, credentials, or repo state.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FS_UNSUPPORTED_ENCODING:')) {
    const fileName = rawMessage.slice('FS_UNSUPPORTED_ENCODING:'.length).trim()
    return {
      code: 'FS_UNSUPPORTED_ENCODING',
      titleZh: `文件 ${fileName} 使用非 UTF-8 编码，已阻止写入`,
      titleEn: `${fileName} uses a non-UTF-8 encoding; write blocked`,
      hintZh: '为防止破坏原有字符编码（如 GB18030 / Windows-1252 / UTF-16），内置编辑器仅支持安全保存 UTF-8 文件。请使用外部编辑器修改此文件。',
      hintEn: 'To prevent encoding corruption, the built-in editor only saves UTF-8 files. Edit this file in an external editor.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('SUBMODULE_DIRTY_DISCARD:')) {
    const subPath = rawMessage.slice('SUBMODULE_DIRTY_DISCARD:'.length).trim()
    return {
      code: 'SUBMODULE_DIRTY_DISCARD',
      titleZh: `子模块 ${subPath} 内部存在未提交改动`,
      titleEn: `Submodule ${subPath} has uncommitted internal changes`,
      hintZh: '为避免强制清空子模块内未跟踪或已修改的代码，已拒绝在父仓库直接丢弃。请将此子模块作为独立仓库打开并逐项处理。',
      hintEn: 'Discarding from the parent repo was blocked to avoid wiping internal changes. Open the submodule as a standalone repository to handle its files safely.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('LOCK_ACTIVE_INTERNAL:')) {
    return {
      code: 'LOCK_FAILED',
      titleZh: '当前仍有正在执行的 Git 写操作',
      titleEn: 'An internal Git write task is still running',
      hintZh: '请等待当前队列中的操作完成后再检查或移除 index.lock。',
      hintEn: 'Wait for active write operations to finish before inspecting or removing index.lock.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('LOCK_CHANGED:')) {
    return {
      code: 'LOCK_FAILED',
      titleZh: '锁文件已被外部 Git 进程更新，已中止删除',
      titleEn: 'Lock file changed externally; removal aborted',
      hintZh: '确认期间 index.lock 的修改时间发生变化，说明仍有外部 Git 进程在活动。请确认外部操作结束后重试。',
      hintEn: 'index.lock was modified or recreated during confirmation, indicating an active external Git process.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('INVALID_REF_NAME:')) {
    const detail = rawMessage.slice('INVALID_REF_NAME:'.length).trim()
    return {
      code: 'UNKNOWN',
      titleZh: '引用或远端名称不合法',
      titleEn: 'Invalid ref or remote name',
      hintZh: detail || '名称不能为空、包含控制字符或以短横线开头。',
      hintEn: detail || 'Name cannot be empty, contain control characters, or start with a dash.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FS_EXTERNAL_CONFLICT:')) {
    const fileName = rawMessage.slice('FS_EXTERNAL_CONFLICT:'.length)
    return {
      code: 'FS_CONFLICT',
      titleZh: `文件 ${fileName} 已被外部程序修改`,
      titleEn: `${fileName} was modified externally`,
      hintZh: '为防止误覆盖其他软件写入的内容，本次保存已暂停。请选择重新加载磁盘最新版本，或强制覆盖保存。',
      hintEn: 'Save paused to avoid overwriting external edits. Reload from disk or force overwrite.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FS_EXTERNAL_DELETED:')) {
    const fileName = rawMessage.slice('FS_EXTERNAL_DELETED:'.length)
    return {
      code: 'FS_CONFLICT',
      titleZh: `文件 ${fileName} 已在磁盘上被外部删除`,
      titleEn: `${fileName} was deleted on disk`,
      hintZh: '你可以选择强制覆盖以重新创建该文件，或放弃当前修改。',
      hintEn: 'Force save to recreate the file, or discard your local draft.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FS_NOT_FOUND:')) {
    const fileName = rawMessage.slice('FS_NOT_FOUND:'.length)
    return {
      code: 'FS_NOT_FOUND',
      titleZh: `当前工作区中找不到文件 ${fileName}`,
      titleEn: `File not found: ${fileName}`,
      hintZh: '该文件可能已在当前版本中删除或重命名，或仅存在于历史提交中。',
      hintEn: 'It may have been deleted or renamed in the current version, or only exist in commit history.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FS_INVALID_NAME:')) {
    const name = rawMessage.slice('FS_INVALID_NAME:'.length).trim()
    return {
      code: 'FS_CONFLICT',
      titleZh: `名称不合法：${name}`,
      titleEn: `Invalid name: ${name}`,
      hintZh: '请避免包含空字符、.git、路径越界或 Windows 非法字符及保留名。',
      hintEn: 'Avoid empty names, .git, traversal segments, or reserved/invalid characters.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FS_EXISTS:')) {
    const name = rawMessage.slice('FS_EXISTS:'.length).trim()
    return {
      code: 'FS_CONFLICT',
      titleZh: `目标已存在：${name}`,
      titleEn: `Already exists: ${name}`,
      hintZh: '为避免覆盖已有文件或目录，操作已取消，请换一个名称。',
      hintEn: 'Operation canceled to avoid overwriting an existing file or folder. Choose another name.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FS_SAME_PATH:')) {
    return {
      code: 'FS_CONFLICT',
      titleZh: '名称未发生变化',
      titleEn: 'Name unchanged',
      hintZh: '请输入不同的文件或目录名称。',
      hintEn: 'Enter a different file or folder name.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FORGE_ENCRYPTION_UNAVAILABLE')) {
    return {
      code: 'AUTH_FAILED',
      titleZh: '系统加密不可用',
      titleEn: 'System encryption unavailable',
      hintZh: '无法使用系统钥匙串加密托管平台访问令牌，因此未保存。',
      hintEn: 'The forge access token could not be encrypted with the system keychain, so it was not saved.',
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FORGE_RATE_LIMIT:')) {
    const provider = rawMessage.slice('FORGE_RATE_LIMIT:'.length)
    return {
      code: 'AUTH_FAILED',
      titleZh: `${provider} API 触发匿名限流或权限不足`,
      titleEn: `${provider} API rate limit exceeded or access denied`,
      hintZh: `请在「偏好设置 → 托管平台」中配置 ${provider} 个人访问令牌（Token）以解锁每小时 5000 次额度与完整访问权限。`,
      hintEn: `Configure your ${provider} Personal Access Token in Settings → Code Forges to unlock full API access.`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FORGE_AUTH_REQUIRED:')) {
    const provider = rawMessage.slice('FORGE_AUTH_REQUIRED:'.length)
    return {
      code: 'AUTH_FAILED',
      titleZh: `${provider} 需要配置访问令牌（Token）`,
      titleEn: `${provider} authentication token required`,
      hintZh: `私有仓库、发表评论或新建 Issue 需要有效的 ${provider} 令牌，请前往「偏好设置 → 托管平台」填写并测试连接。`,
      hintEn: `Private repos, commenting, and creating issues require a valid ${provider} token in Settings → Code Forges.`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FORGE_NOT_FOUND:')) {
    const provider = rawMessage.slice('FORGE_NOT_FOUND:'.length)
    return {
      code: 'AUTH_FAILED',
      titleZh: `${provider} 找不到该仓库或当前令牌无权访问`,
      titleEn: `${provider} repository not found or token lacks access`,
      hintZh: `请确认远程仓库存在且地址正确；若该仓库为私有仓库，或使用的是细粒度令牌（Fine-grained Token），请检查令牌是否已勾选此仓库的访问权限。`,
      hintEn: `Verify the remote repository exists; if it is private or you use a Fine-grained Token, make sure this repository is granted access.`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FORGE_FORBIDDEN:')) {
    const rest = rawMessage.slice('FORGE_FORBIDDEN:'.length)
    const idx = rest.indexOf(':')
    const provider = idx >= 0 ? rest.slice(0, idx) : rest
    const detail = idx >= 0 ? rest.slice(idx + 1) : 'HTTP 403'
    return {
      code: 'AUTH_FAILED',
      titleZh: `${provider} 权限不足，操作被拒绝`,
      titleEn: `${provider} permission denied`,
      hintZh: `当前访问令牌或账号没有执行该操作的权限（${detail}）。请检查令牌权限范围（如 Issues / Pull requests 读写权限）或仓库授权范围。`,
      hintEn: `Your token or account lacks permission for this action (${detail}). Check token scopes and repository access.`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FORGE_NETWORK_ERROR:')) {
    const rest = rawMessage.slice('FORGE_NETWORK_ERROR:'.length)
    const idx = rest.indexOf(':')
    const provider = idx >= 0 ? rest.slice(0, idx) : rest
    const detail = idx >= 0 ? rest.slice(idx + 1) : ''
    return {
      code: 'NETWORK_ERROR',
      titleZh: `无法连接到 ${provider} 接口`,
      titleEn: `Unable to reach ${provider} API`,
      hintZh: `网络请求失败（${detail || '连接异常'}），请检查网络连接或系统代理配置后重试。`,
      hintEn: `Network request failed (${detail || 'connection error'}). Check your network or proxy settings and retry.`,
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('PROXY_ERROR:')) {
    const proxyCode = rawMessage.slice('PROXY_ERROR:'.length).trim()
    if (proxyCode === 'ENCRYPTION_UNAVAILABLE') {
      return {
        code: 'UNKNOWN',
        titleZh: '系统加密存储不可用',
        titleEn: 'System encryption is unavailable',
        hintZh: '当前系统未启用安全密钥存储，无法保存代理密码。',
        hintEn: 'OS secure credential storage is unavailable, so the proxy password cannot be saved.',
        rawMessage,
        command
      }
    }
    if (proxyCode === 'INVALID_HOST') {
      return {
        code: 'UNKNOWN',
        titleZh: '代理服务器地址为空',
        titleEn: 'Proxy host is required',
        hintZh: '手动代理模式下请填写有效的代理服务器地址或 IP。',
        hintEn: 'Enter a valid proxy hostname or IP address for manual proxy mode.',
        rawMessage,
        command
      }
    }
    if (proxyCode === 'INVALID_PORT') {
      return {
        code: 'UNKNOWN',
        titleZh: '代理端口无效',
        titleEn: 'Invalid proxy port',
        hintZh: '请输入 1 到 65535 之间的有效端口号。',
        hintEn: 'Enter a valid port number between 1 and 65535.',
        rawMessage,
        command
      }
    }
  }

  if (rawMessage.startsWith('AI_ERROR:')) {
    const rest = rawMessage.slice('AI_ERROR:'.length)
    const idx = rest.indexOf(':')
    const aiCode = idx >= 0 ? rest.slice(0, idx) : rest
    const detail = idx >= 0 ? rest.slice(idx + 1) : ''
    const text = AI_ERROR_TEXT[aiCode] ?? AI_ERROR_TEXT.REQUEST_FAILED
    const fill = (s: string) => s.replace('{detail}', detail)
    return {
      code: 'UNKNOWN',
      titleZh: fill(text.titleZh),
      titleEn: fill(text.titleEn),
      hintZh: fill(text.hintZh),
      hintEn: fill(text.hintEn),
      rawMessage,
      command
    }
  }

  if (rawMessage.startsWith('FORGE_API_ERROR:')) {
    const rest = rawMessage.slice('FORGE_API_ERROR:'.length)
    const idx = rest.indexOf(':')
    const provider = idx >= 0 ? rest.slice(0, idx) : rest
    const detail = idx >= 0 ? rest.slice(idx + 1) : ''
    return {
      code: 'UNKNOWN',
      titleZh: `${provider} 接口返回错误`,
      titleEn: `${provider} API returned an error`,
      hintZh: detail || '请求未能完成，请稍后重试或检查平台配置。',
      hintEn: detail || 'The request could not be completed. Please retry or check your forge settings.',
      rawMessage,
      command
    }
  }

  const noSubMatch = rawMessage.match(/NO_SUB_REPOS_FOUND:(\d+)/)
  if (noSubMatch) {
    const depth = Number(noSubMatch[1])
    return {
      code: 'NOT_A_REPO',
      titleZh: `该目录及向下 ${depth} 级子目录中均未找到 Git 仓库`,
      titleEn: `No Git repositories found within ${depth} subfolder level(s)`,
      hintZh: '请确认选择的目录正确，或在「偏好设置 → Git 与同步」中调大子仓库自动扫描深度。',
      hintEn: 'Check the selected folder or increase the auto-scan depth in Settings → Git & Sync.',
      rawMessage,
      command
    }
  }

  if (lower.includes('not a git repository')) {
    return {
      code: 'NOT_A_REPO',
      titleZh: '该目录不是有效的 Git 仓库',
      titleEn: 'Not a valid Git repository',
      hintZh: '请选择包含 .git 目录的本地项目文件夹。',
      hintEn: 'Please choose a local folder containing a .git directory.',
      rawMessage,
      command
    }
  }

  if (
    lower.includes('would be overwritten by') ||
    lower.includes('please commit your changes or stash them') ||
    lower.includes('local changes to the following files would be overwritten')
  ) {
    return {
      code: 'UNCOMMITTED_CHANGES',
      titleZh: '工作区存在未提交改动，操作已中止',
      titleEn: 'Uncommitted local changes prevented this action',
      hintZh: '请先提交改动、储藏（Stash）或丢弃冲突文件后再重试，避免覆盖本地代码。',
      hintEn: 'Commit, stash, or discard the conflicting local changes before retrying.',
      rawMessage,
      command
    }
  }

  if (
    lower.includes('conflict') ||
    lower.includes('automatic merge failed') ||
    lower.includes('could not apply')
  ) {
    return {
      code: 'MERGE_CONFLICT',
      titleZh: '检测到合并或变基冲突',
      titleEn: 'Merge or cherry-pick conflict detected',
      hintZh: '部分文件存在内容冲突。请查看底部命令日志定位冲突文件，解决后暂存并提交，或选择中止当前操作。',
      hintEn: 'Some files have conflicting changes. Inspect the command log, resolve conflicts, then stage and commit.',
      rawMessage,
      command
    }
  }

  if (
    lower.includes('authentication failed') ||
    lower.includes('permission denied (publickey)') ||
    lower.includes('could not read username') ||
    lower.includes('invalid username or password') ||
    lower.includes('terminal prompts disabled')
  ) {
    return {
      code: 'AUTH_FAILED',
      titleZh: '远程仓库身份验证失败',
      titleEn: 'Remote authentication failed',
      hintZh: '请检查本机 SSH 密钥、Git 凭证管理器或令牌权限配置，也可先在系统终端执行一次验证。',
      hintEn: 'Check your SSH key, Git credential manager, or access token configuration.',
      rawMessage,
      command
    }
  }

  if (
    lower.includes('could not resolve host') ||
    lower.includes('failed to connect') ||
    lower.includes('unable to access') ||
    lower.includes('connection timed out')
  ) {
    return {
      code: 'NETWORK_ERROR',
      titleZh: '无法连接到远程仓库',
      titleEn: 'Unable to reach remote repository',
      hintZh: '请检查网络连接、代理设置或远程仓库地址是否正确。',
      hintEn: 'Check your network connection, proxy configuration, or remote URL.',
      rawMessage,
      command
    }
  }

  if (
    lower.includes('non-fast-forward') ||
    lower.includes('fetch first') ||
    lower.includes('failed to push some refs')
  ) {
    return {
      code: 'NON_FAST_FORWARD',
      titleZh: '远程存在更新的提交，推送被拒绝',
      titleEn: 'Push rejected due to remote updates',
      hintZh: '请先执行拉取（Pull）合并远程最新提交后再推送；如确需覆盖远程历史，请谨慎使用强制推送。',
      hintEn: 'Pull remote changes before pushing, or use force push carefully if rewriting history.',
      rawMessage,
      command
    }
  }

  if (
    lower.includes('has no upstream branch') ||
    lower.includes('no tracking information') ||
    lower.includes('does not appear to be a git repository')
  ) {
    return {
      code: 'NO_UPSTREAM',
      titleZh: '当前分支尚未关联远程上游分支',
      titleEn: 'No upstream tracking branch configured',
      hintZh: '请确认仓库已配置远程仓库，或在推送时自动建立上游追踪关联。',
      hintEn: 'Make sure a remote is configured or publish this branch with upstream tracking.',
      rawMessage,
      command
    }
  }

  if (lower.includes('is not fully merged')) {
    return {
      code: 'BRANCH_NOT_MERGED',
      titleZh: '该分支包含尚未合并的提交',
      titleEn: 'Branch is not fully merged',
      hintZh: '普通删除已被阻止以保护提交历史。如确认不再需要这些提交，可选择强制删除。',
      hintEn: 'Safe delete was blocked to preserve unmerged commits. Use force delete only if sure.',
      rawMessage,
      command
    }
  }

  if (lower.includes('already exists')) {
    return {
      code: 'BRANCH_EXISTS',
      titleZh: '同名的分支或标签已存在',
      titleEn: 'Branch or tag already exists',
      hintZh: '请更换其他名称后重试。',
      hintEn: 'Please pick a different name and try again.',
      rawMessage,
      command
    }
  }

  if (lower.includes('index.lock') || lower.includes('unable to create') && lower.includes('.lock')) {
    return {
      code: 'LOCK_FAILED',
      titleZh: '仓库当前被其他 Git 进程锁定',
      titleEn: 'Repository is locked by another Git process',
      hintZh: '可能正有 IDE 或终端在执行 Git 写操作，请稍后重试。',
      hintEn: 'Another Git process may be writing to this repository. Retry shortly.',
      rawMessage,
      command
    }
  }

  if (lower.includes('hook') || lower.includes('pre-commit') || lower.includes('commit-msg')) {
    return {
      code: 'HOOK_FAILED',
      titleZh: 'Git 钩子脚本 (Hook) 检查未通过',
      titleEn: 'Git hook rejected the operation',
      hintZh: '请展开底部命令日志查看钩子脚本返回的具体检查错误。',
      hintEn: 'Open the command log drawer to inspect the hook output.',
      rawMessage,
      command
    }
  }

  if (lower.includes('patch does not apply') || lower.includes('corrupt patch')) {
    return {
      code: 'PATCH_FAILED',
      titleZh: '局部改动应用失败',
      titleEn: 'Failed to apply partial patch',
      hintZh: '文件内容可能已发生变化，请刷新差异后重新选择代码块或行。',
      hintEn: 'File contents may have changed. Refresh the diff and try again.',
      rawMessage,
      command
    }
  }

  if (lower.includes('nothing to commit')) {
    return {
      code: 'NOTHING_TO_COMMIT',
      titleZh: '暂存区没有可提交的更改',
      titleEn: 'Nothing staged to commit',
      hintZh: '请先将需要提交的文件或代码块添加到“已暂存”区域。',
      hintEn: 'Stage at least one file or hunk before committing.',
      rawMessage,
      command
    }
  }

  return {
    code: 'UNKNOWN',
    titleZh: 'Git 命令执行失败',
    titleEn: 'Git command failed',
    hintZh: '可展开底部命令日志查看原始 Git 输出，快速定位具体原因。',
    hintEn: 'Expand the command log drawer below to inspect the raw Git output.',
    rawMessage,
    command
  }
}
