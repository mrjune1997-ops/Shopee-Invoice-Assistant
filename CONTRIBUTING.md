# 贡献指南（Contributing）

感谢你愿意改进 Shopee 发票批量下载助手！为了让协作高效、可追溯，请按下面的规范提交 Issue 和 Pull Request。

## 1. 行为准则

- 友善、对事不对人；尊重不同的使用场景与技术选择。
- **不要**在 Issue / PR 中粘贴真实店铺名称、店铺 ID、发票 PDF、CSV 清单、Cookie、Session 或登录凭据。
- 本项目仅用于下载使用者本人有权访问的店铺单据，不接受绕过登录、验证码、权限控制或批量爬取他人数据的改动。

## 2. 报告问题（Issue）

1. 先搜索已有 Issue（含已关闭的），避免重复。
2. 选择模板提交（`.github/ISSUE_TEMPLATE/`）：
   - 缺陷：`bug_report.yml`
   - 功能建议：`feature_request.yml`
   - 安全漏洞：**不要开公开 Issue**，按 [SECURITY.md](SECURITY.md) 私密报告。
3. 必填内容：扩展版本（面板右下角显示，如 0.1.4）、浏览器及版本、Shopee 站点/地区、复现步骤、期望行为、实际行为（报错原文）、是否使用店铺专用浏览器。

### 脱敏红线（强制）

以下内容**任何情况下都不得**出现在 Issue、PR、评论、截图、录屏或日志附件中：

| 禁止内容 | 举例 |
| --- | --- |
| 真实店铺身份 | 真实店铺名称、`nsc_shop_id` 店铺 ID、店铺后台截图中的账号信息 |
| 真实单据文件 | 发票 / 收据 / 账单明细 PDF 原文、CSV 清单、发票编号与金额 |
| 登录凭据 | Cookie、Session、Token、Authorization 头、密码、验证码 |
| 本机隐私路径 | 含真实用户名的下载目录、浏览器 profile 路径 |
| 后台接口细节 | 带签名或会话参数的下载地址（用 `https://seller.shopee.cn/api/...` 占位即可） |

安全替代物：

- 用 `example.th`、`demo.my`、`100000001` 之类的假店铺名和假 ID 描述问题；
- 截图前遮挡店铺名称、切换器、下载路径、金额与发票号；
- 优先附上扩展「导出诊断」生成的 JSON，并检查其中 `path`、月份等字段是否可公开。

## 3. 提交代码（Pull Request）

### 3.1 流程

1. 先在 Issue 里对齐问题（小改动 / 纯文档可跳过）；
2. Fork 本仓库，从 `main` 切出分支；
3. 按下面的规范提交；
4. 完成 3.4 的验证并在 PR 描述中写清环境与结果；
5. 使用 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md) 填写，关联 Issue 用 `Closes #<number>`；
6. 维护者 Review 通过后由维护者合并，**贡献者不要自行合并或强推 `main`**。

### 3.2 分支命名

| 类型 | 前缀 | 示例 |
| --- | --- | --- |
| 新功能 / 页面适配 | `feat/` | `feat/vietnam-billing-labels` |
| 缺陷修复 | `fix/` | `fix/window-open-bridge-timeout` |
| 文档 | `docs/` | `docs/install-edge-steps` |
| 杂项 / 测试 / 重构 | `chore/` | `chore/portable-browser-tests` |

- 全小写，用连字符分隔，简明描述主题；一个分支只做一件事。

### 3.3 提交信息

采用 Conventional Commits 风格：

```
<type>(<scope>): <summary>

<可选正文：原因、影响范围、注意事项>
```

- `type`：`feat` / `fix` / `docs` / `refactor` / `chore` / `test`
- `scope`（可选）：`content` / `background` / `bridge` / `core` / `popup` / `tests` / `docs`
- 示例：`fix(core): tighten invoice download URL allowlist for new tax-document paths`
- 一个提交表达一个逻辑改动；不要在一个提交里混入全仓库格式化。

### 3.4 验证要求

无需安装任何 npm 依赖，提交 PR 前请在仓库根目录运行：

```bash
npm test       # Node 单元测试（core + background）
npm run check  # manifest 引用检查 + 脚本语法检查
```

涉及页面扫描、下载、翻页或权限逻辑的改动，请说明是否运行过浏览器模拟测试（`tests/run-browser.cjs`），并附上脱敏后的结果；未运行时请注明「仅 Node 测试」。真实店铺验证请在 PR 中说明站点、单据类型与结果，不要附真实店铺信息和单据原文。

### 3.5 代码约定

- 扩展运行时不引入第三方依赖，不增加远程请求；不得把页面数据、下载地址或文件发送到 `seller.shopee.cn` 之外的任何地方。
- 所有下载地址必须经过 `document-url.js` / `core.js` 的校验（仅 `https://seller.shopee.cn` 同源、`/api/v…` 路径、允许的文档关键字与下载动作、无 URL 凭据）；**不要放宽白名单来适配某个页面**，应先补模拟用例。
- 新增或修改 `chrome.runtime.onMessage` 消息类型时，必须同时校验 `sender`、`msg.context` 与页面路径；后台不得信任内容脚本传入的任意路径或文件名。
- 归档目录必须使用 `C.sanitize` / `C.folder` 生成相对路径，禁止绝对路径、`..` 与非法字符。
- 保留现有中文用户提示的风格；错误信息中不得输出完整下载地址。
- 修改 `extension/manifest.json` 时同步检查 `tests/check-manifest.cjs` 与 README 权限说明。

### 3.6 发布流程（维护者）

1. 更新 `extension/manifest.json` 与 `package.json` 的版本号；
2. 更新 `CHANGELOG.md` 与 `.github/release-notes/vX.Y.Z.md`；
3. 运行 `npm test`、`npm run check`，并重新运行浏览器模拟测试；
4. 用脱敏后的 `extension/` 与说明文档重新打包 `dist/shopee-invoice-helper-<version>.zip`（`extension/` 位于压缩包顶层目录）；
5. 在 GitHub 创建 Release 并上传 zip，写入 SHA-256。

## 4. 许可证

提交贡献即表示你同意以 [MIT License](LICENSE) 授权你的贡献。
