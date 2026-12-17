# Hive Link · 蜂群

在 DeepSeek Harness 里，看一群蜜蜂把一次对话酿成蜜。

蜂后代表主会话，工蜂代表子智能体。点一只蜂，看看它刚刚做了什么。用「飞行回放」重新看一遍它们如何分头出发、采集、归巢。

[npm](https://www.npmjs.com/package/dsh-hive-link) · [安装](#安装) · [飞行回放](#飞行回放) · [离线包](https://github.com/toolsetlink/dsh-hive/releases/latest) · [反馈问题](https://github.com/toolsetlink/dsh-hive/issues) · [English](#english)

![Hive Link 飞行回放，点亮蜂群的每一步](https://raw.githubusercontent.com/toolsetlink/dsh-hive/main/docs/screenshots/flight.webp)

*画面由插件渲染，演示会话使用虚构的数据。*

## 安装

在 DSH **插件 → 添加插件 ▾ → 安装第三方插件** 的「包名或地址」中输入下面的包名，核对来源后安装。

```text
dsh-hive-link
```

打开任意会话，点击 **蜂群**。窗口较窄时，从 **更多会话视图** 里查找。也可以在右侧栏的新标签页打开迷你蜂园。无需配置或 API 密钥。

**首次发布提示**　部分 DSH 版本对新包有 [24 小时等待期](https://dshmarket.com/zh/guides/release-age-wait/)。刚发布时若找不到版本，可以在同一输入框指定 `dsh-hive-link@0.2.1`，或稍后重试。

**从旧版升级**　先卸载本项目原先的 `@toolsetlink/dsh-hive` 或早期本地开发版，再安装 `dsh-hive-link`，避免重复注册同一会话视图。已保存的 DSH 会话可以继续回放。npm 上的 `dsh-hive` 属于另一款工具。

### Web 版

```sh
dsh plugin --profile web add dsh-hive-link
dsh web
```

### 兼容和离线安装

已在 DeepSeek Harness `0.3.0-rc.3` 验证。插件声明的版本范围为 `>=0.3.0-rc.3 <0.4.0`。3D 画面需要 WebGL 2，无法使用时会显示可点选的成员列表。

如果 npm 暂时无法连接，下载 [GitHub Releases](https://github.com/toolsetlink/dsh-hive/releases/latest) 中的预构建 `.tgz`，在同一个输入框中填写文件的绝对路径。也可解压发行页的 `dsh-hive-link-版本号.zip`，填入解压后的 `dsh-hive-link` 目录绝对路径并保留该目录。GitHub 自动生成的 Source code 压缩包需要自行构建。

## 蜂园里有什么

- **出发与归巢**　会话开始后，蜂后从高处起飞，工蜂在花丛和巢口间穿梭。成功的工具调用和有输出的回复会送回一滴蜜。拖动画面可水平和垂直调整视角，右下角可复位。
- **成员档案**　点选蜜蜂或名册，查看成员的状态、最近动作和工具调用。蜂园最多同时绘制 12 只蜂，优先展示工作中的成员，名册与统计仍包含整个会话家族。
- **任务巢格**　团队任务板有任务时优先使用它，否则显示当前 DSH 任务树的叶子任务。任务全部完成且蜂群收工，才显示「满载归巢」。
- **收获**　每 10,000 个输出 token 酿成一罐蜜。打开「收获」可复制采蜜手记或保存 PNG。蜜量只代表输出量，工具错误会单独统计。
- **安静陪伴**　音效默认关闭。开启系统的减少动态效果后，蜂群保持静止，进度仍会更新。

![蜂群采蜜与任务巢格](https://raw.githubusercontent.com/toolsetlink/dsh-hive/main/docs/screenshots/garden.png)

## 飞行回放

点 **重放**，Hive 会按需读取当前会话和已知子会话的已有记录，按时间还原成员入场、工具调用、回复、任务进度和归巢。拖动时间轴前后查看，选择 0.5× 至 16× 调整速度。播完可选「再看一次」，也可以随时「回到实时」。

- 回放会压缩长等待，并给紧邻的动作留出观看时间。上方时钟显示原事件时间，进度条显示剪辑后的播放时长。
- 回放只读，不会重新调用模型、运行工具或写回会话。右侧栏继续显示实时数据。返回实时后再开始新一轮回放，即可包含新产生的记录。
- 历史无法完整读取时会标明「部分记录不可用」，对应成员仅回放可读的近期片段。未记录的内容无法还原。
- Hive 使用 DSH 自身的事件和投影，不另存聊天正文或工具结果，也不向第三方发送会话数据。界面可能显示文件名、命令摘要、搜索词和任务名称。分享截图或手记前请检查可见信息。

![Hive Link 导出的示例收获卡](https://raw.githubusercontent.com/toolsetlink/dsh-hive/main/docs/screenshots/harvest.png)

## 开发与打包

需要 Node.js 22.19+（22.x）或 24+，以及 pnpm 10.11.0。打包脚本在 macOS 和 Linux 上使用 npm、tar 和 zip。

```sh
git clone https://github.com/toolsetlink/dsh-hive.git hive
cd hive
pnpm install --frozen-lockfile
pnpm build
pnpm package
```

开发时将构建后的仓库目录作为本地插件添加到 DSH。`pnpm package` 依次执行类型检查、单元测试、构建和打包，输出 `dist/*.tgz`、`dist/*.zip` 和 `dist/SHA256SUMS`。下载发行附件后，可在同一目录下执行 `shasum -a 256 -c SHA256SUMS` 验证两份安装包。

- `src/host` 注册 DSH 会话投影，`src/shared` 保存实时与回放共用的事件处理逻辑。
- `src/client` 包含 Three.js 场景、可拖动的回放时间轴、会话视图和侧栏。
- [DSH 组合包开发文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)介绍了安装和 profile 机制。

## English

Hive Link turns your DeepSeek Harness session into a 3D bee garden. The queen follows the main conversation. Each worker represents a subagent. Click a bee to inspect its latest actions, or select **Replay** to revisit recorded events without running tools again.

Under **Plugins**, open the menu next to **Add plugin**, choose the third-party option, and enter `dsh-hive-link`. Open **Hive Link** in a conversation. For the Web profile, run `dsh plugin --profile web add dsh-hive-link`. The plugin needs no API keys and sends no conversation data to third parties.

## License

[Apache-2.0](LICENSE) · [Third-party notices](NOTICE)
