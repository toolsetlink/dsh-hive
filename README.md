# Hive Link · 蜂群

在 DeepSeek Harness 里，看一群蜜蜂把一次对话酿成蜜。

蜂后代表主会话，工蜂代表子智能体。点一只蜂，看看它刚刚做了什么。用「飞行回放」重新看一遍它们如何分头出发、采集、归巢。

现在有两个主题：原版的 **晴昼蜂园**，以及把上下文、花田、蜂语与时谱铺开来的 **蜂群图鉴**。在蜂群视图右上角的 ⚙ 设置里随时切换。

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

## 主题与设置

- **晴昼蜂园**　原版主题：3D 蜂园、蜜罐、任务巢格和飞行回放。
- **蜂群图鉴**　在蜂园之上打开一块「图鉴」：蜜脾、花田、蜂语、时谱四块面板，以及更详细的成员档案和收获账本。

在任意蜂群视图（完整视图或右侧栏迷你视图）右上角打开 ⚙ **设置**，选择主题。切换立即生效，选择保存在此浏览器；两个主题读同一份会话数据，随时可以换回来。设置里还有音效开关、音量、回放默认速度和「恢复默认」。

![蜂群图鉴：上下文蜜脾](https://raw.githubusercontent.com/toolsetlink/dsh-hive/main/docs/screenshots/atlas.png)

## 蜂群图鉴

选中 **蜂群图鉴** 后，蜂园与 HUD 之下会多出一块「图鉴」，四个分页共享同一份家族数据：

- **蜜脾**　每只蜂的上下文窗口：已用 / 窗口、百分比与一排巢格。系统提示词、工具定义、消息和余量分别着色；有实时投影时给出三类构成的估算，并显示缓存命中、推理 token、封盖次数与回收 token。没有窗口数据的成员显示为「—」。
- **封盖**　压缩（compaction）在蜜脾上表现为封盖，并记录本次回收的 token；剪枝记为「清巢」。这些事件也进入飞行动态与回放。
- **花田**　工具参数里出现过的文件：读 / 写次数、活跃条与最近活跃。只看路径，不读取文件内容。搜索、命令等没有路径的调用不会进入花田。
- **蜂语**　`send_message` 的最近预览（发件人 → 收件人 + 摘要），以及由 subagent 目录和 parent 关系折出的蜂群家谱。
- **时谱**　轮次 / 步数 / 封盖 / 回收四格计数；首字延迟、输出速度、模型耗时与工具耗时；来自 DSH `turnOutline` 的最近对话章节（问 / 答预览）；goal 目标与轮次；最近上下文的压力小柱；封盖记录。
- **工蜂画像**　成员档案会按最近工具组合给出「操控蜂 / 筑巢蜂 / 侦察蜂…」的称号，并补上上下文占用条、输入 / 推理 token、花田、蜂语与封盖计数。
- **收获账本**　蜂群图鉴主题下的收获卡增加封盖、回收上下文、缓存命中、花田与蜂语五格。

**数据口径**　蜜脾的窗口与压力来自 DSH 内置的 `contextPressure`、`contextBreakdown`、`tokenUsage` 与 `sessionStats`（token-meter）投影；章节来自 `turnOutline`，目标来自 `goal`。这些是当前会话的实时投影，在飞行回放期间会暂时收起；回放里的蜜脾只使用从事件折出的窗口与压力。不是每个 DSH 版本或每个成员都提供全部投影，缺失时卡片会留白或显示「—」。构成是启发式估算，不是计费数据。

## 飞行回放

点 **重放**，Hive 会按需读取当前会话和已知子会话的已有记录，按时间还原成员入场、工具调用、回复、任务进度和归巢。拖动时间轴前后查看，选择 0.5× 至 16× 调整速度。播完可选「再看一次」，也可以随时「回到实时」。

- 回放会压缩长等待，并给紧邻的动作留出观看时间。上方时钟显示原事件时间，进度条显示剪辑后的播放时长。
- 回放只读，不会重新调用模型、运行工具或写回会话。右侧栏继续显示实时数据。返回实时后再开始新一轮回放，即可包含新产生的记录。
- 历史无法完整读取时会标明「部分记录不可用」，对应成员仅回放可读的近期片段。未记录的内容无法还原。
- 回放包含换路（`request/context`）、封盖与清巢事件，时谱与飞行动态会按当时的时刻显示它们。
- Hive 使用 DSH 自身的事件和投影，不另存聊天正文或工具结果，也不向第三方发送会话数据。界面可能显示文件名、命令摘要、搜索词、任务名称、消息摘要与对话章节预览。分享截图或手记前请检查可见信息。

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
- `src/client` 包含 Three.js 场景、可拖动的回放时间轴、会话视图和侧栏；`atlas.ts` / `components/AtlasView.tsx` / `components/AtlasBoard.tsx` 是蜂群图鉴（内部仍沿用 atlas 命名）主题，`preferences.ts` / `components/SettingsOverlay.tsx` 是主题与产品设置。
- [DSH 组合包开发文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)介绍了安装和 profile 机制。

## English

Hive Link turns your DeepSeek Harness session into a 3D bee garden. The queen follows the main conversation. Each worker represents a subagent. Click a bee to inspect its latest actions, or select **Replay** to revisit recorded events without running tools again.

Under **Plugins**, open the menu next to **Add plugin**, choose the third-party option, and enter `dsh-hive-link`. Open **Hive Link** in a conversation. For the Web profile, run `dsh plugin --profile web add dsh-hive-link`. The plugin needs no API keys and sends no conversation data to third parties.

Two themes share one dataset: the original **Sunlit Garden** and **Hive Field Guide**, which adds context combs, a file field, waggle messages and a chronicle. Open the gear in the Hive view (full or sidebar) → **Product settings** to pick a theme; the choice is saved in this browser. The same dialog holds sound, volume and the default replay speed. The atlas reads DSH's built-in `contextPressure`, `contextBreakdown`, `tokenUsage`, `sessionStats`, `turnOutline` and `goal` projections where available; missing data simply shows a dash. Compositions are heuristics, not billing figures.

## License

[Apache-2.0](LICENSE) · [Third-party notices](NOTICE)
