# Hive Link · 蜂群

在 DeepSeek Harness 里，看一群蜜蜂把一次对话酿成蜜。

蜂后代表主会话，工蜂代表子智能体。点一只蜂，看看它刚刚做了什么。用「飞行回放」重新看一遍它们如何分头出发、采集、归巢。

在 **晴昼蜂园**，文件读写会让雏菊开花。等蜂群回来，巢门口还会有一封给你的信。

[npm](https://www.npmjs.com/package/dsh-hive-link) · [安装](#安装) · [飞行回放](#飞行回放) · [离线包](https://github.com/toolsetlink/dsh-hive-link/releases/latest) · [反馈问题](https://github.com/toolsetlink/dsh-hive-link/issues) · [English](#english)

![Hive Link 飞行回放，点亮蜂群的每一步](https://raw.githubusercontent.com/toolsetlink/dsh-hive-link/main/docs/screenshots/flight.webp)

*画面由插件渲染，演示会话使用虚构的数据。*

## 安装

在 DSH **插件 → 添加插件 ▾ → 安装第三方插件** 的「包名或地址」中输入下面的包名，核对来源后安装。

```text
dsh-hive-link
```

打开任意会话，点击 **蜂群**。窗口较窄时，从 **更多会话视图** 里查找。也可以在会话右侧栏打开 **蜂群** 标签页。无需配置或 API 密钥。

**首次发布提示**　部分 DSH 版本对新包有 [24 小时等待期](https://dshmarket.com/zh/guides/release-age-wait/)。刚发布时若找不到版本，可以在同一输入框指定 `dsh-hive-link@0.3.0`，或稍后重试。

**从旧版升级**　先卸载本项目原先的 `@toolsetlink/dsh-hive` 或早期本地开发版，再安装 `dsh-hive-link`，避免重复注册同一会话视图。已保存的 DSH 会话可以继续回放。npm 上的 `dsh-hive` 属于另一款工具。

### Web 版

```sh
dsh plugin --profile web add dsh-hive-link
dsh web
```

### 兼容和离线安装

已在 DeepSeek Harness `0.3.0-rc.3` 验证。插件声明的版本范围为 `>=0.3.0-rc.3 <0.4.0`。3D 画面需要 WebGL 2，无法使用时会显示可点选的成员列表。

如果 npm 暂时无法连接，下载 [GitHub Releases](https://github.com/toolsetlink/dsh-hive-link/releases/latest) 中的预构建 `.tgz`，在同一个输入框中填写文件的绝对路径。也可解压发行页的 `dsh-hive-link-版本号.zip`，填入解压后的 `dsh-hive-link` 目录绝对路径并保留该目录。GitHub 自动生成的 Source code 压缩包需要自行构建。

## 蜂园里有什么

- **出发与归巢**　会话开始后，蜂后从高处起飞，工蜂在花丛和巢口间穿梭。成功的工具调用和有输出的回复会送回一滴蜜。拖动画面可水平和垂直调整视角，右下角可复位。
- **成员档案**　点选蜜蜂或名册，查看成员的状态、最近动作和工具调用。蜂园最多同时绘制 12 只蜂，优先展示工作中的成员，名册与统计仍包含整个会话家族。
- **任务巢格**　团队任务板有任务时优先使用它，否则显示当前 DSH 任务树的叶子任务。任务全部完成且蜂群收工，才显示「满载归巢」。
- **收获**　每 10,000 个输出 token 酿成一罐蜜。打开「收获」可复制采蜜手记或保存 PNG。蜜量只代表输出量，工具错误会单独统计。
- **安静陪伴**　音效默认关闭。开启系统的减少动态效果后，蜂群保持静止，进度仍会更新。

## 晴昼蜂园

主页面和右侧栏都可以看蜂群飞行、查看任务和动态、打开收获卡、回放章节。蜜蜂歇脚时也会轻轻悬停。拖动空白处可以旋转蜂岛，点右下角的箭头重置。右上角可进入沉浸模式，也可以在 **设置** 调整音效、音量和默认回放速度。

npm 发布更高的正式版本后，蜂园顶部会显示可升级的版本。点击提示可打开 DSH 的插件详情。

![晴昼蜂园里归巢的蜜蜂、花田、来信与蜜罐，使用模拟会话](https://raw.githubusercontent.com/toolsetlink/dsh-hive-link/main/docs/screenshots/garden.png)

[查看右侧栏截图](https://raw.githubusercontent.com/toolsetlink/dsh-hive-link/main/docs/screenshots/sidebar.png)

- **点蜜蜂**　它会朝你歪歪头。档案里有工种、输入、推理、缓存命中率和最近动作。点 **看看蜜脾** 查看它的上下文，点 **蜂群小记** 查看蜂群分工、传话和事件。
- **点雏菊**　每个文件对应一朵花。读写成功时花朵舒展，写过的花会变成珊瑚色。不同成员访问同一路径会合并计数。岛上保留六个花位，点 **花田** 可以查看所有文件、成功次数、失败和进行中的操作。点首次或最近活动的时间可以跳到对应回放。
- **点蜂巢**　小蜜脾用 100 格表示上下文窗口。把指针移到图例上可以看清每个分项。斜纹表示按 DSH 默认自动压缩策略与请求输出上限估算的预留空间。缺少参数时不画斜纹。
- **点信封**　蜂后完成一轮、蜂群都回巢后，巢门前会出现带心形封蜡的信。信里的花朵和蜜罐来自这次会话。下一轮出发时，信封会收起来。
- **点重放**　选择对话章节，或拖动曲线回到某一刻，花朵、蜜脾与成员记录会一起变化。选中时间线后可用左右方向键逐步查看。点 **封盖前** 和 **封盖后** 比较上下文变化，剪枝另标为清巢。只有旧记录与替换内容能对应时，才显示扣除摘要成本后的净减少量。

当前会话优先使用 DSH 的 `contextPressure`、`contextBreakdown`、`turnOutline`、`sessionStats` 和 `goal` 投影。安装 dsh-context 后，还可利用 `contextTimeline` 补充技能与注入的估算。蜂园打开时会分批读取当前会话家族的历史事件，之后按游标增量更新。回放使用开始时的历史记录，缺失的数据会标明或留空。上下文分项与压缩净变化均为估算，不能作为计费依据。

## 飞行回放

在主页面或右侧栏点 **重放**，可以按时间回看当前会话及已知子会话中的成员入场、工具调用、回复、任务进度和归巢。拖动时间轴前后查看，选择 0.5× 至 16× 调整速度。播完可选「再看一次」，也可以随时「回到实时」。

- 回放会压缩长等待，并给紧邻的动作留出观看时间。上方时钟显示原事件时间，进度条显示剪辑后的播放时长。
- 回放只读，不会重新调用模型、运行工具或写回会话。当前视图的回放与其它蜂园视图相互独立。返回实时后再开始新一轮回放，即可包含新产生的记录。
- 历史无法完整读取时会标明「部分记录不可用」，对应成员仅回放可读的近期片段。未记录的内容无法还原。
- 回放包含换路（`request/context`）、封盖与清巢事件，时间线会按事件发生的时刻显示它们。
- Hive 使用 DSH 自身的事件和投影，不另存聊天正文或工具结果，也不向第三方发送会话数据。界面可能显示文件名、命令摘要、搜索词、任务名称、消息摘要与对话章节预览。分享截图或手记前请检查可见信息。

![Hive Link 导出的示例收获卡](https://raw.githubusercontent.com/toolsetlink/dsh-hive-link/main/docs/screenshots/harvest.png)

## 开发与打包

需要 Node.js 22.19+（22.x）或 24+，以及 pnpm 10.11.0。打包脚本在 macOS 和 Linux 上使用 npm、tar 和 zip。

```sh
git clone https://github.com/toolsetlink/dsh-hive-link.git
cd dsh-hive-link
pnpm install --frozen-lockfile
pnpm build
pnpm package
```

开发时将构建后的仓库目录作为本地插件添加到 DSH。`pnpm package` 依次执行类型检查、单元测试、构建和打包，输出 `dist/*.tgz`、`dist/*.zip` 和 `dist/SHA256SUMS`。下载发行附件后，可在同一目录下执行 `shasum -a 256 -c SHA256SUMS` 验证两份安装包。

- `src/host` 注册 DSH 会话投影，`src/shared` 保存实时与回放共用的事件处理逻辑。
- `src/client` 包含 Three.js 场景、回放、会话视图和侧栏。由 `amber.ts` 整理历史，`amberScene.ts` 为原有蜂岛添加交互和动效，`components/Atlas*.tsx` 负责交互。`preferences.ts` 与 `components/SettingsOverlay.tsx` 管理回放和产品设置。
- [DSH 组合包开发文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)介绍了安装和 profile 机制。

## English

Hive Link turns your DeepSeek Harness session into a 3D bee garden. The queen follows the main conversation. Each worker represents a subagent. Click a bee to inspect its latest actions, or select **Replay** to revisit recorded events without running tools again.

Under **Plugins**, open the menu next to **Add plugin**, choose the third-party option, and enter `dsh-hive-link`. Open **Hive Link** in a conversation. For the Web profile, run `dsh plugin --profile web add dsh-hive-link`. The plugin needs no API keys and sends no conversation data to third parties.

The **Sunlit Garden** is available in the conversation view and right sidebar. A notice at the top appears when a newer stable build is available on npm. Tap a bee for a little greeting and its work history. Flowers bloom when a bee reads or writes a file. Open the envelope by the door when the bees return. Click the hive for a 100-cell view of the context window, then use **Replay** to visit a chapter or compare the moments before and after compaction. Replay uses a snapshot of recorded events. **Back to live** restores the latest activity.

Context composition, reserved space and net reductions are estimates. The plugin uses DSH session projections and paginated event history. The optional dsh-context plugin can provide additional detail about skills and injected context.

## License

[Apache-2.0](LICENSE) · [Third-party notices](NOTICE)
