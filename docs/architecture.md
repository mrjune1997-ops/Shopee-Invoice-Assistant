# 架构与安全边界

## 组件

| 文件 | 运行环境 | 职责 |
| --- | --- | --- |
| `extension/document-url.js` | 页面 MAIN 世界 / 内容脚本 / Service Worker | 唯一的文档下载地址白名单校验：仅 `https://seller.shopee.cn` 同源、`/api/v…` 路径、包含发票/收据/明细关键字与下载动作、可选 `blob:` 临时文件；拒绝带 URL 凭据与不符合格式的 `invoice_id` |
| `extension/core.js` | 内容脚本 / 后台 / Node 测试 | 纯函数：单据类型识别与分类、归档路径 `folder()`、去重键 `key()`、文件名清洗与生成、月份规范化、文件头类型识别、CSV 转义 |
| `extension/background.js` | Service Worker | 校验消息来源页面与上下文；保存文件并等待 `chrome.downloads` 确认完成；维护本机下载历史（最多 10,000 条）；匹配原生下载并建议归档文件名 |
| `extension/bridge.js` | 页面 MAIN 世界（`document_start`） | 仅在内容脚本发起单次点击时捕获 `window.open` / `<a>` / Blob 临时下载地址；保留网页原有行为，不全局遍历链接 |
| `extension/content.js` | 隔离世界（`document_idle`） | 注入右下角面板；扫描当前页入口；逐份触发、翻页、跳过、重试；生成清单 CSV 与脱敏诊断 |
| `extension/popup.*` | 扩展弹窗 | 在发票页面重新显示或唤起面板 |

## 一次下载的流程

1. 内容脚本扫描表格行，按完整文案把操作入口分为 `invoice` / `receipt` / `billing`；`Download All`、`Grand Total`、`批量下载` 等不会被识别为单据入口。
2. 对每个入口：
   - **已有同站下载地址**：直接校验后交给后台保存；
   - **需要点击页面**：在发票页面给元素打上一次性标记，通过 `postMessage` 让 MAIN 世界的桥接脚本执行一次 `click()`，桥接脚本把捕获到的地址或原生下载信息发回；
   - **原生下载**：后台用 `onDeterminingFilename` 在该次点击的 12 秒窗口内匹配精确地址，匹配成功才改写归档路径；无法确认的标记为「待核对」。
3. 内容脚本拉取文件（`fetch`，携带正常登录 Cookie），校验大小（≤20 MB）和文件头类型后，以 `data:` 形式交给后台。
4. 后台再次校验 `sender`（必须是 `seller.shopee.cn/portal/*` 顶层 frame）、`context`（店铺 ID 与店铺名与页面一致）、消息类型、文件头与声明类型，调用 `chrome.downloads.download` 保存到 `Shopee发票/店铺_ID/月份/类型/`。
5. 后台在 `downloads.onChanged` 中等待状态变为 `complete` 且文件存在，才写入本机历史；中断、文件被删除或 HTML/JSON 错误页都不算成功。

## 安全边界

- **最小权限**：仅 `downloads`、`storage`、`activeTab`；主机范围仅 `https://seller.shopee.cn/portal/*`。不读取全部 Cookie（`cookies` 权限未申请），不请求账号密码。
- **无外部传输**：扩展代码不向 `seller.shopee.cn` 之外发起任何请求；下载地址与文件内容只在本机与 Shopee 页面会话中流动。
- **来源校验**：后台对每条消息调用 `verifyPage`，同时校验 `sender.url`、`sender.frameId === 0`、`sender.tab.url`；兼容 `history.replaceState` 时通过 `tabs.sendMessage` 向同一文档确认当前页面。店铺 ID 不一致或店铺名变化时拒绝保存。
- **路径安全**：所有归档目录由 `C.folder()` 生成，`C.sanitize()` 去除 `<>:"/\|?*`、控制字符、方向控制符与 `.`/`..` 片段并保留 Windows 保留名处理；后台不拼接内容脚本传入的绝对路径。
- **地址安全**：所有下载地址必须通过 `document-url.js`；桥接脚本拦截非 HTTPS 或含凭据的链接并提示用户手动核对，不放行到 `javascript:` 等协议。
- **错误信息脱敏**：内容脚本显示错误前把 URL 替换为 `[地址]`；诊断 JSON 只含页面结构、数量、状态与节点类名，不含 Cookie、金额、发票正文或下载链接。

## 测试夹具

`tests/browser-*.js` 使用 Playwright 拦截 `https://seller.shopee.cn/**`，返回本地模拟页面与模拟 PDF，不请求真实店铺。测试中的店铺名与 ID 均为虚构占位（`example.th`、`demo.my`、`demo.vn`、`100000001` 等）。
