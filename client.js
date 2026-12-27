window.__ModuleLoader__.load({
  id: '@local/kyoki-workstation-relay',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const useLayoutEffect = React.useLayoutEffect || useEffect

    const NS = 'relay'
    const PANEL_ID = 'kyoki-workstation-relay'
    const POLL_MS = 3000
    const SIDEBAR_PREF_KEY = 'kwr.sidebar.' + 'takeover.v6'
    const COLLAPSED_KEY = 'kwr.sidebar.collapsed'
    // Default sessions shown per workspace before the rest fold into a render-only bucket.
    // The effective value lives in sidebarView.overflowThreshold (clamped to 3-50).
    const SESSION_OVERFLOW_THRESHOLD = 5
    const OVERFLOW_THRESHOLD_MIN = 3
    const OVERFLOW_THRESHOLD_MAX = 50
    const OVERFLOW_EXPANDED_KEY = 'kwr.sidebar.overflowExpanded.v1'

    function normalizeOverflowThreshold(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return SESSION_OVERFLOW_THRESHOLD
      return Math.min(OVERFLOW_THRESHOLD_MAX, Math.max(OVERFLOW_THRESHOLD_MIN, Math.round(value)))
    }

    function parseOverflowThresholdInput(raw) {
      if (typeof raw === 'number') return normalizeOverflowThreshold(raw)
      const text = String(raw ?? '').trim()
      if (text === '') return SESSION_OVERFLOW_THRESHOLD
      const numeric = Number(text)
      return normalizeOverflowThreshold(Number.isFinite(numeric) ? numeric : NaN)
    }

    const ZH = {
      'panel.title': 'KyokiSynchronizationRatio',
      'common.loading': '加载中…',
      'common.refresh': '刷新',
      'common.cancel': '取消',
      'common.save': '保存',
      'common.saved': '已保存',
      'common.updated': '已更新',
      'common.removed': '已移除',
      'common.done': '已完成',
      'common.enabled': '已启用',
      'common.disabled': '已停用',
      'common.dismiss': '关闭',
      'pref.localOnly': '布局仅保存在本机；宿主未保存，其他设备可能看不到此变更。',
      'path.copy': '复制本机路径',
      'path.copied': '已复制工作区路径',
      'path.copyFailed': '无法复制路径，请手动选择复制',
      'path.none': '本机未挂载此工作区，没有可用的电脑文件路径',
      'group.moveUp': '上移分组',
      'group.moveDown': '下移分组',
      'group.collapse': '折叠分组',
      'group.expand': '展开分组',
      'group.hideWorkspaces': '隐藏此分组包含的工作区',
      'group.restoreWorkspaces': '恢复显示工作区',
      'group.hiddenBadge': '工作区已隐藏 · 仍会同步',
      'panel.hiddenTitle': '已隐藏的工作区组',
      'panel.hiddenHint': '隐藏仅影响侧栏显示，不删除分组，也不停止同步；可在下方恢复。',
      'panel.restore': '恢复显示',
      'panel.hiddenCount': '{count} 个工作区已隐藏',
      'panel.noHidden': '当前没有隐藏的工作区组',
      'panel.crashed': '这个面板遇到了意外错误，但侧栏与其他页面仍可用。',
      'panel.backOverview': '返回总览',
      'panel.syncEngine': '同步引擎',
      'panel.sidebarBeautify': '分组美化',
      'activity.running': '运行中',
      'activity.completed': '刚完成',
      'activity.minutes': '{count} 分钟前',
      'activity.hours': '{count} 小时前',
      'activity.days': '{count} 天前',
      'activity.none': '暂无活动',
      'common.back': '返回',
      'common.copy': '复制',
      'common.copied': '已复制',
      'status.device': '本机',
      'pair.localCard': '本机配对信息',
      'pair.deviceLabel': '设备名称/标签',
      'pair.deviceUuid': '设备标识（非指纹）',
      'pair.accountReady': '已登录 DeepSeek 账号，可生成账号指纹',
      'pair.accountIdentityMissing': '已保存登录凭据，但未取得账号 ID，无法生成账号指纹',
      'pair.accountTimeout': '读取 DeepSeek 账号状态超时',
      'pair.accountError': '读取 DeepSeek 账号状态失败',
      'pair.blockedTitle': '同账号校验暂不可用，未生成配对码',
      'pair.disableAndGenerate': '暂停同账号校验并生成配对码',
      'pair.loginHint': '使用账号指纹前，请先在 DSH 登录 DeepSeek 账号，再刷新并重新开启校验。',
      'pair.fingerprintUnavailable': '账号指纹不可用',
      'pair.fingerprintPending': '正在读取账号指纹…',
      'pair.fingerprintCopy': '复制账号指纹',
      'pair.fingerprintLocal': '本机对该配对码的账号指纹（随码变化）',
      'pair.hostFingerprint': '主机显示的账号指纹',
      'pair.fingerprintMatch': '与主机指纹一致',
      'pair.fingerprintMismatch': '与主机指纹不一致，请核对主机屏幕',
      'pair.copyDeviceId': '复制设备标识',
      'pair.listenerFailed': '局域网监听失败',
      'pair.refreshStatus': '刷新配对状态',
      'status.listen': '监听',
      'status.insecure': '对等服务为明文 HTTP，仅限可信局域网；跨网请用 TLS 或 WebDAV/SFTP。',
      'status.shares': '共享',
      'status.peers': '端点',
      'status.queue': '排队',
      'status.conflicts': '冲突',
      'status.paused': '暂停',
      'status.account': '账号',
      'status.signedIn': '已登录',
      'status.signedOut': '未登录',
      'status.never': '尚未同步',
      'tree.workspaces': '工作区',
      'tree.peers': '设备端点',
      'tree.sessions': '会话同步',
      'sessions.archived': '已归档会话',
      'sessions.local': '本机会话',
      'sessions.export': '导出到会话归档',
      'sessions.exporting': '导出中…',
      'sessions.refresh': '刷新会话列表',
      'sessions.emptyArchived': '暂无归档会话；在下方本机会话中选择已结束的会话导出。',
      'sessions.emptyLocal': '本机没有可读取的会话',
      'sessions.pickHint': '从左侧选择归档或本机会话查看操作。',
      'sessions.revision': '归档修订',
      'sessions.branches': '分叉分支',
      'sessions.noBranches': '没有分叉',
      'sessions.takenOver': '已接管为新会话',
      'sessions.localSession': '本机会话',
      'sessions.cwd': '工作目录',
      'sessions.live': '运行中',
      'sessions.ended': '已结束',
      'sessions.push': '推送到对端',
      'sessions.pull': '拉取对端会话',
      'sessions.takeoverPath': '接管到新会话的目标目录',
      'sessions.takeover': '接管为新的 DSH 会话（fork）',
      'sessions.resolveUseRemote': '采用远端分支',
      'sessions.resolveKeepLocal': '保留本地',
      'sessions.resolveFork': '另存为新单元',
      'sessions.imported': '会话已同步',
      'sessions.exported': '会话已导出到归档',
      'sessions.pushed': '已推送到对端',
      'sessions.pulled': '已从对端拉取',
      'sessions.bulkTitle': '批量删除已暂停，等待确认',
      'sessions.bulkAccept': '确认删除',
      'sessions.bulkDismiss': '取消',
      'group.new': '新建分组',
      'group.namePlaceholder': '分组名称',
      'group.rename': '重命名',
      'group.delete': '删除分组',
      'group.deleteConfirm': '删除该分组？只删除分组本身，不删除文件或共享。',
      'group.share': '把此分组登记为共享',
      'group.shareCandidate': '候选目录',
      'group.shareConfirm': '确认登记',
      'group.moveTo': '所属分组',
      'group.none': '未分组',
      'group.empty': '这个分组里还没有工作区。',
      'group.origin.homepage': '来自 homepage 快照',
      'group.origin.local': 'Relay 自有分组',
      'group.offline': 'homepage 当前离线，分组来自上次保存的快照',
      'tree.manualShares': '手动登记的共享',
      'tree.overview': '概览',
      'tree.empty': '暂无内容；先登记共享目录或配对设备。',
      'tree.addPeer': '配对 / 添加端点',
      'tree.register': '登记共享',
      'group.ungrouped': '未分组',
      'dir.loading': '加载目录…',
      'dir.unreadable': '目录不可读',
      'rule.include': '同步',
      'rule.exclude': '排除',
      'rule.pause': '暂停',
      'rule.inherit': '继承',
      'rule.cycle': '切换规则',
      'rule.source.self': '本目录设定',
      'rule.source.ancestor': '继承自上级',
      'rule.source.default': '默认（同步）',
      'mode.send-receive': '双向',
      'mode.send-only': '仅发送',
      'mode.receive-only': '仅接收',
      'dir2.send': '仅发',
      'dir2.receive': '仅收',
      'dir2.both': '双向',
      'dir2.off': '关闭',
      'peer.online': '在线',
      'peer.degraded': '降级',
      'peer.offline': '离线',
      'peer.tokenOk': '已存令牌',
      'peer.remove': '移除',
      'peer.removeConfirm': '移除该端点？其令牌将一并删除。',
      'peer.toggle': '启用同步',
      'peer.kind.local-path': '本地路径 / WSL',
      'peer.kind.lan': '局域网对等',
      'peer.kind.webdav': 'WebDAV',
      'peer.kind.sftp': 'SSH/SFTP',
      'share.health': '同步状态',
      'share.noErrors': '最近一轮无错误',
      'share.failed': '失败',
      'share.remove': '移除共享',
      'share.removeConfirm': '移除该共享的同步登记？本地文件不受影响。',
      'share.syncNow': '立即同步',
      'share.path': '路径',
      'share.mode': '方向',
      'detail.title.share': '共享详情',
      'detail.title.peer': '端点详情',
      'detail.title.dir': '目录规则',
      'detail.title.group': '分区',
      'detail.overview.hint': '从左侧树选择节点，查看详情与操作。',
      'detail.overflowThreshold': '每工作区直出会话数',
      'detail.overflowThresholdRange': '3–50',
      'detail.peers': '同步到这些端点',
      'detail.direction': '方向',
      'detail.enabled': '启用',
      'detail.label': '名称',
      'banner.conflicts': '个冲突待裁决',
      'banner.mappings': '待映射共享',
      'conflicts.local': '保留本地',
      'conflicts.remote': '采用远端',
      'conflicts.both': '两份都留',
      'conflicts.localSide': '本地',
      'conflicts.remoteSide': '远端',
      'mappings.placeholder': '本机目录的绝对路径…',
      'mappings.map': '指定位置',
      'mappings.dismiss': '忽略',
      'mappings.from': '来自',
      'pair.title': '配对另一台 DSH 设备',
      'pair.hostCard': '出示配对码（我是主机）',
      'pair.hostDesc': '让另一台设备连到本机；码 2 分钟内有效。',
      'pair.hostAction': '生成配对码',
      'pair.joinCard': '输入配对码（加入设备）',
      'pair.joinDesc': '用对方出示的码完成配对。',
      'pair.joinAction': '填写配对信息',
      'pair.expiresIn': '剩余',
      'pair.expired': '已过期，请重新生成',
      'pair.regenerate': '重新生成',
      'pair.address': '对端地址（含端口）',
      'pair.code': '配对码',
      'pair.connect': '连接',
      'pair.connecting': '连接中…',
      'pair.success': '配对成功，设备已加入端点列表。',
      'pair.share': '绑定共享',
      'pair.sharePlaceholder': '请选择要共享的工作区…',
      'pair.chooseFirst': '先选择一个共享，再生成配对码。',
      'pair.noShares': '还没有共享。请先在工作区里登记一个共享。',
      'pair.ownFingerprint': '本机账号指纹',
      'pair.peerFingerprint': '对端账号指纹',
      'pair.fingerprintHint': '同一 DeepSeek 账号下，指纹用于核对身份；账号 ID 不会离开本机。',
      'pair.deviceOnly': '配对只针对设备，不绑定工作区或共享；配对后再选择同步目录。',
      'pair.verifyTitle': '同账号校验（可选）',
      'pair.verifyDesc': '仅允许同一 DeepSeek 账号的设备配对，直接复用 DSH 登录状态。',
      'pair.accountSignedIn': '已登录 DeepSeek 账号',
      'pair.accountSignedOut': '当前 DSH 未检测到 DeepSeek 账号登录（设备配对仍可用）',
      'pair.accountUnavailable': '此宿主无法检测 DeepSeek 账号状态（同账号校验不可用）',
      'pair.listenOff': '局域网监听未开启（默认关闭）；开启后其他设备才能用配对码连接。',
      'pair.enableListen': '开启局域网配对',
      'status.accountSignedIn': 'DeepSeek 已登录',
      'group.addSub': '添加子分组',
      'group.color': '颜色',
      'group.orderUp': '上移',
      'group.orderDown': '下移',
      'pair.listenAt': '本机监听',
      'error.rpc-unavailable': '页面未连接到 DSH，命令没有送达。',
      'error.generic': '操作没有完成',
      'sidebar.title': '工作区',
      'sidebar.search': '搜索工作区与会话',
      'sidebar.searchPlaceholder': '搜索工作区、会话标题或 ID',
      'sidebar.closeSearch': '关闭搜索',
      'sidebar.addWorkspace': '添加工作区',
      'sidebar.more': '更多选项',
      'sidebar.loading': '加载中…',
      'sidebar.loadingGroups': '正在载入分组…',
      'sidebar.groupUnavailable': '分组暂不可用，当前按未分组显示。',
      'sidebar.groupStale': '分组同步中断，当前显示上次保存的分组。',
      'sidebar.retry': '重试',
      'sidebar.showArchived': '显示已归档会话',
      'sidebar.useNative': '恢复原生侧边栏',
      'sidebar.enableGrouped': '启用分组侧边栏',
      'sidebar.takeoverLabel': '分组侧边栏',
      'sidebar.newSessionIn': '在此工作区新建会话',
      'sidebar.moreFor': '更多工作区操作',
      'sidebar.groupingFor': '归入分组…',
      'sidebar.back': '返回',
      'sidebar.noGroup': '未分组',
      'sidebar.newGroup': '新建分组并归入…',
      'sidebar.newGroupPrompt': '新分组名称',
      'sidebar.groupCreated': '已新建分组并归入工作区',
      'sidebar.renameWorkspace': '重命名工作区…',
      'sidebar.renamePrompt': '工作区新名称',
      'sidebar.revealWorkspace': '在文件管理器中显示',
      'sidebar.archiveAllSessions': '归档所有会话',
      'sidebar.archiveAllDone': '已归档该工作区的所有会话',
      'sidebar.archiveAllUnavailable': '当前宿主不支持归档所有会话',
      'sidebar.archiveAllActive': '有活跃会话未归档，请先结束或暂停正在运行的会话',
      'sidebar.registerShare': '登记为共享',
      'sidebar.shareRegistered': '已登记为共享',
      'sidebar.syncNow': '立即同步',
      'sidebar.syncPaused': '已暂停同步',
      'sidebar.syncMustResume': '先恢复同步',
      'sidebar.syncBusy': '同步正在进行，请稍后再试',
      'sidebar.syncing': '正在同步…',
      'sidebar.synced': '本轮同步已完成',
      'sidebar.syncEngineOff': '同步引擎已停用',
      'sidebar.pauseSync': '暂停同步',
      'sidebar.resumeSync': '恢复同步',
      'sidebar.deleteWorkspace': '删除工作区…',
      'sidebar.deleteBlocked': '先在中继面板移除共享登记',
      'sidebar.deleteWorkspaceConfirm': '从 DSH 注销此工作区？不会删除目录、文件或会话。',
      'sidebar.workspaceDeleted': '工作区已注销',
      'sidebar.noSessions': '还没有会话',
      'sidebar.noWorkspaces': '还没有工作区。点击 + 添加工作区。',
      'sidebar.noMatches': '没有匹配的工作区或会话',
      'sidebar.unassigned': '未归入工作区',
      'sidebar.moreSessions': '还有 {count} 个更早会话',
      'sidebar.newSession': '新会话',
      'sidebar.untitled': '未命名会话',
      'sidebar.running': '运行中',
      'sidebar.archived': '已归档，不可直接打开',
      'sidebar.openFailed': '无法打开会话',
      'sidebar.crashed': '分组侧边栏渲染失败，已恢复原生侧边栏。',
      'sidebar.pinned': '已置顶',
      'sessionMenu.more': '更多会话操作',
      'sessionMenu.pin': '置顶会话',
      'sessionMenu.unpin': '取消置顶',
      'sessionMenu.rename': '重命名会话…',
      'sessionMenu.renameTitle': '重命名会话',
      'sessionMenu.nameLabel': '会话名称',
      'sessionMenu.markRead': '标为已读',
      'sessionMenu.markUnread': '标为未读',
      'sessionMenu.fork': '分叉会话',
      'sessionMenu.copyId': '复制 Session ID',
      'sessionMenu.copied': '已复制 Session ID',
      'sessionMenu.copyFailed': '复制 Session ID 失败',
      'sessionMenu.openFolder': '打开本地工作区文件夹',
      'sessionMenu.shared': '已登记为共享',
      'sessionMenu.noWorkspace': '无工作区',
      'sessionMenu.noFolder': '无法定位工作区目录',
      'sessionMenu.openFailed': '无法打开本地工作区文件夹',
      'sessionMenu.openUnavailable': '当前环境不支持打开本地文件夹',
      'sessionMenu.archive': '归档会话',
      'sessionMenu.unarchive': '取消归档',
      'sessionMenu.archiveTitle': '归档会话？',
      'sessionMenu.archiveRunning': '会话仍有运行中的活动。确认后会停止这些活动并归档；以后可在“显示已归档会话”中取消归档。',
      'sessionMenu.archiveConfirm': '停止并归档',
      'sessionMenu.archived': '会话已归档',
      'sessionMenu.unarchived': '已取消归档',
      'sessionMenu.pinned': '已置顶',
      'sessionMenu.unpinned': '已取消置顶',
      'sessionMenu.forked': '已创建分叉会话',
      'sessionMenu.renamed': '会话已重命名',
      'sessionMenu.markedRead': '已标为已读',
      'sessionMenu.markedUnread': '已标为未读',
      'sessionMenu.failed': '会话操作没有完成',
      'sessionMenu.archiveUnavailable': '当前宿主不支持归档会话',
      'sessionMenu.forkUnavailable': '当前宿主不支持分叉会话',
      'dialog.confirm': '确认',
      'dialog.close': '关闭对话框',
      'group.childName': '子分组名称',
      'group.newChild': '新建子组…',
      'group.addChild': '新建子组…',
      'group.childCreated': '子分组已创建',
      'group.newChildAndAssign': '新建子组并归入…',
      'group.newRootAndAssign': '新建分组并归入…',
      'group.move': '移动到…',
      'group.moveTitle': '把分组移动到…',
      'group.moveRoot': '移到顶层',
      'group.moveToGroup': '移动到分组…',
      'group.moved': '分组已移动',
      'group.registerShare': '登记为共享',
      'group.registerOverlap': '候选目录与现有共享重叠，请先处理已有共享登记。',
      'group.deleteDetail': '删除此分组？子组上移，直属工作区变为未分组，共享只解绑不删目录。',
      'group.actions': '分组操作',
      'group.noParents': '没有其他可用的父分组',
      'group.pickerLabel': '选择逻辑分组',
      'group.unnamed': '分组名称不能为空',
      'sessionMenu.archiveDetail': '会话仍有运行中的活动。确认后会停止这些活动并归档；以后可在“显示已归档会话”中取消归档。',
      'viewOptions.label': '视图选项',
      'viewOptions.groupBy': '分组方式',
      'viewOptions.groupWorkspace': '按工作区',
      'viewOptions.groupWorkspaceTree': '按工作区树',
      'viewOptions.groupFlat': '平铺',
      'viewOptions.orderBy': '排序方式',
      'viewOptions.orderManual': '手动',
      'viewOptions.orderUpdated': '最近更新',
      'viewOptions.filterBy': '归档会话',
      'viewOptions.hideArchived': '隐藏已归档',
      'viewOptions.showArchived': '显示已归档',
      'viewOptions.onlyArchived': '仅显示已归档',
      'viewOptions.kyoki': 'Kyoki 工作站——启用分组侧边栏',
      'parent.addWorkspace': '添加父工作区',
      'parent.addGroup': '添加父逻辑分组',
      'parent.newGroupTitle': '新建父逻辑分组',
      'parent.groupName': '父分组名称',
      'parent.addedGroup': '已添加父逻辑分组',
      'parent.addedWorkspace': '已添加父工作区',
      'parent.workspaceExists': '上一级目录已经是工作区',
      'parent.workspacePartial': '父目录已登记为工作区，但归组失败；请在管理面板手动归入。',
      'parent.noParentPath': '上一级已经是根目录，无法再添加父工作区',
      'parent.createFailed': '无法添加父工作区',
      'drag.hintWorkspace': '长按拖动工作区到分组可快速归入',
      'drag.hintGroup': '长按拖动分组可换父级、移入其他分组或调整同级顺序',
      'drag.pickupWorkspace': '正在拖动工作区 {name}',
      'drag.pickupGroup': '正在拖动分组 {name}',
      'drag.gripWorkspace': '按住拖动以移动工作区 {name}',
      'drag.gripGroup': '按住拖动以移动分组 {name}',
      'drag.dropGroup': '归入分组：{name}',
      'drag.dropWorkspace': '归入 {name} 所在分组',
      'drag.dropUngroup': '移到未分组',
      'drag.intoGroup': '成为 {name} 的子分组',
      'drag.beforeGroup': '移到 {name} 之前',
      'drag.afterGroup': '移到 {name} 之后',
      'drag.dropRoot': '移到顶层末尾',
      'drag.invalid': '该位置不能放置',
      'drag.cancel': '已取消拖动',
      'drag.done': '分组已更新',
      'drag.ungrouped': '未分组',
      'drag.groupMoveHint': '拖动分组到另一个分组可移入成为子组',
      'drag.rootZone': '拖到这里移到顶层末尾',
      'drag.ungroupZone': '拖到这里移出分组（未分组）',
      'group.previewRoot': '未分组',
      'scope.title': '会话同步范围',
      'scope.files': '只同步工作区内文件',
      'scope.all': '同步工作区内全部会话',
      'scope.selected': '部分同步（选择会话）',
      'scope.saveSelected': '保存所选会话',
      'scope.unavailable': '会话同步仅适用于绑定具体工作区的 LAN 共享；组级共享或非 LAN 端点只同步文件。',
      'scope.noSessions': '该工作区还没有会话',
      'scope.live': '运行中，结束后自动同步',
      'scope.note': '首次同步会在对端新建 DSH 会话并归档；后续更新仅入归档，分叉需手动选择。',
      'scope.status': '会话同步状态',
      'mapping.title': '同步映射',
      'mapping.groups': '对端逻辑分组 → 本机分组',
      'mapping.groupNameLocal': '保持本机组名',
      'mapping.groupNameRemote': '跟随对端组名（仅本机显示别名）',
      'mapping.newGroup': '新建同名本机组',
      'mapping.workspaces': '对端工作区目录 → 本机目录',
      'mapping.relative': '相对目录',
      'mapping.leaf': '实际目录名',
      'mapping.pickWorkspace': '选择本机工作区…',
      'mapping.map': '映射到此工作区',
      'mapping.ignore': '忽略',
      'mapping.ignored': '已忽略',
      'mapping.linked': '已映射',
      'mapping.pending': '待确认',
      'mapping.none': '尚无对端映射数据；同步一次后出现。',
      'mapping.noLeak': '绝对路径仅保留在本机；对端只看到相对目录和实际叶子名。',
    }
    const EN = {
      'panel.title': 'KyokiSynchronizationRatio',
      'common.loading': 'Loading…',
      'common.refresh': 'Refresh',
      'common.cancel': 'Cancel',
      'common.save': 'Save',
      'common.saved': 'Saved',
      'common.updated': 'Updated',
      'common.removed': 'Removed',
      'common.done': 'Done',
      'common.enabled': 'Enabled',
      'common.disabled': 'Disabled',
      'common.dismiss': 'Dismiss',
      'pref.localOnly': 'Saved in this browser only; host save failed, so other devices may miss this change.',
      'path.copy': 'Copy local path',
      'path.copied': 'Workspace path copied',
      'path.copyFailed': 'Could not copy the path; select the text to copy it manually',
      'path.none': 'This workspace is not mounted on this computer; no local path is available',
      'group.moveUp': 'Move group up',
      'group.moveDown': 'Move group down',
      'group.collapse': 'Collapse group',
      'group.expand': 'Expand group',
      'group.hideWorkspaces': 'Hide workspaces in this group',
      'group.restoreWorkspaces': 'Restore workspaces',
      'group.hiddenBadge': 'Workspaces hidden · still syncing',
      'panel.hiddenTitle': 'Hidden workspace groups',
      'panel.hiddenHint': 'Hiding only changes the sidebar; groups and sync stay intact. Restore them below.',
      'panel.restore': 'Restore',
      'panel.hiddenCount': '{count} workspaces hidden',
      'panel.noHidden': 'No hidden workspace groups',
      'panel.crashed': 'This panel hit an unexpected error. The sidebar and other pages remain available.',
      'panel.backOverview': 'Back to overview',
      'panel.syncEngine': 'Sync engine',
      'panel.sidebarBeautify': 'Grouped sidebar',
      'activity.running': 'Running',
      'activity.completed': 'Just completed',
      'activity.minutes': '{count} min ago',
      'activity.hours': '{count} hr ago',
      'activity.days': '{count} days ago',
      'activity.none': 'No activity yet',
      'common.back': 'Back',
      'common.copy': 'Copy',
      'common.copied': 'Copied',
      'status.device': 'This device',
      'pair.localCard': 'This device',
      'pair.deviceLabel': 'Device name / label',
      'pair.deviceUuid': 'Device identifier (not a fingerprint)',
      'pair.accountReady': 'Signed in to DeepSeek; account fingerprint is available',
      'pair.accountIdentityMissing': 'Credentials stored, but no account ID was available',
      'pair.accountTimeout': 'Reading DeepSeek account status timed out',
      'pair.accountError': 'Reading DeepSeek account status failed',
      'pair.blockedTitle': 'Same-account verification is unavailable; no code was created',
      'pair.disableAndGenerate': 'Pause same-account verification and create a code',
      'pair.loginHint': 'Sign in to DeepSeek in DSH, refresh, then enable verification to use account fingerprints.',
      'pair.fingerprintUnavailable': 'Account fingerprint unavailable',
      'pair.fingerprintPending': 'Reading account fingerprint…',
      'pair.fingerprintCopy': 'Copy account fingerprint',
      'pair.fingerprintLocal': 'This device\'s account fingerprint for this code (changes with the code)',
      'pair.hostFingerprint': 'Host account fingerprint',
      'pair.fingerprintMatch': 'Matches the host fingerprint',
      'pair.fingerprintMismatch': 'Does not match the host fingerprint; check the host screen',
      'pair.copyDeviceId': 'Copy device identifier',
      'pair.listenerFailed': 'LAN listener failed',
      'pair.refreshStatus': 'Refresh pairing status',
      'status.listen': 'Listening',
      'status.insecure': 'Peers use plain HTTP on trusted LANs only; use TLS or WebDAV/SFTP across networks.',
      'status.shares': 'Shares',
      'status.peers': 'Peers',
      'status.queue': 'Queued',
      'status.conflicts': 'Conflicts',
      'status.paused': 'paused',
      'status.account': 'Account',
      'status.signedIn': 'signed in',
      'status.signedOut': 'signed out',
      'status.never': 'never synced',
      'tree.workspaces': 'Workspaces',
      'tree.peers': 'Devices & endpoints',
      'tree.sessions': 'Session sync',
      'sessions.archived': 'Archived sessions',
      'sessions.local': 'Local sessions',
      'sessions.export': 'Export to session archive',
      'sessions.exporting': 'Exporting…',
      'sessions.refresh': 'Refresh sessions',
      'sessions.emptyArchived': 'No archived sessions. Export an ended local session from the list below.',
      'sessions.emptyLocal': 'No readable local sessions',
      'sessions.pickHint': 'Choose an archived or local session on the left to see its actions.',
      'sessions.revision': 'Archive revision',
      'sessions.branches': 'Diverged branches',
      'sessions.noBranches': 'No divergence',
      'sessions.takenOver': 'Taken over as a new session',
      'sessions.localSession': 'Local session',
      'sessions.cwd': 'Working directory',
      'sessions.live': 'Live',
      'sessions.ended': 'Ended',
      'sessions.push': 'Push to peer',
      'sessions.pull': 'Pull peer sessions',
      'sessions.takeoverPath': 'Target directory for the new session',
      'sessions.takeover': 'Take over as a new DSH session (fork)',
      'sessions.resolveUseRemote': 'Use remote branch',
      'sessions.resolveKeepLocal': 'Keep local',
      'sessions.resolveFork': 'Save as new unit',
      'sessions.imported': 'Session synced',
      'sessions.exported': 'Session exported to archive',
      'sessions.pushed': 'Pushed to peer',
      'sessions.pulled': 'Pulled from peer',
      'sessions.bulkTitle': 'Bulk deletion paused for confirmation',
      'sessions.bulkAccept': 'Confirm deletion',
      'sessions.bulkDismiss': 'Cancel',
      'group.new': 'New group',
      'group.namePlaceholder': 'Group name',
      'group.rename': 'Rename',
      'group.delete': 'Delete group',
      'group.deleteConfirm': 'Delete this group? Only the group is removed, never files or shares.',
      'group.share': 'Share this group',
      'group.shareCandidate': 'Candidate directory',
      'group.shareConfirm': 'Register this directory',
      'group.moveTo': 'Group',
      'group.none': 'Ungrouped',
      'group.empty': 'This group has no workspaces yet.',
      'group.origin.homepage': 'from homepage snapshot',
      'group.origin.local': 'Relay-owned group',
      'group.offline': 'homepage is offline; showing the last saved snapshot',
      'tree.manualShares': 'Manually registered shares',
      'tree.overview': 'Overview',
      'tree.empty': 'Nothing yet. Register a shared folder or pair a device.',
      'tree.addPeer': 'Pair / add endpoint',
      'tree.register': 'Register share',
      'group.ungrouped': 'Ungrouped',
      'dir.loading': 'Loading folders…',
      'dir.unreadable': 'Folder unreadable',
      'rule.include': 'Sync',
      'rule.exclude': 'Exclude',
      'rule.pause': 'Pause',
      'rule.inherit': 'Inherit',
      'rule.cycle': 'Cycle rule',
      'rule.source.self': 'Set on this folder',
      'rule.source.ancestor': 'Inherited',
      'rule.source.default': 'Default (sync)',
      'mode.send-receive': 'Two-way',
      'mode.send-only': 'Send only',
      'mode.receive-only': 'Receive only',
      'dir2.send': 'send',
      'dir2.receive': 'receive',
      'dir2.both': 'two-way',
      'dir2.off': 'off',
      'peer.online': 'Online',
      'peer.degraded': 'Degraded',
      'peer.offline': 'Offline',
      'peer.tokenOk': 'token saved',
      'peer.remove': 'Remove',
      'peer.removeConfirm': 'Remove this peer? Its token is deleted too.',
      'peer.toggle': 'Sync enabled',
      'peer.kind.local-path': 'Local path / WSL',
      'peer.kind.lan': 'LAN peer',
      'peer.kind.webdav': 'WebDAV',
      'peer.kind.sftp': 'SSH/SFTP',
      'share.health': 'Sync health',
      'share.noErrors': 'No errors in the latest pass',
      'share.failed': 'failed',
      'share.remove': 'Remove share',
      'share.removeConfirm': 'Remove this share registration? Local files are untouched.',
      'share.syncNow': 'Sync now',
      'share.path': 'Path',
      'share.mode': 'Direction',
      'detail.title.share': 'Share details',
      'detail.title.peer': 'Peer details',
      'detail.title.dir': 'Folder rules',
      'detail.title.group': 'Partition',
      'detail.overview.hint': 'Select a node on the left to view details and actions.',
      'detail.overflowThreshold': 'Sessions shown per workspace',
      'detail.overflowThresholdRange': '3–50',
      'detail.peers': 'Sync with these peers',
      'detail.direction': 'Direction',
      'detail.enabled': 'Enabled',
      'detail.label': 'Label',
      'banner.conflicts': 'conflicts need a decision',
      'banner.mappings': 'unmapped shares',
      'conflicts.local': 'Keep local',
      'conflicts.remote': 'Take remote',
      'conflicts.both': 'Keep both',
      'conflicts.localSide': 'local',
      'conflicts.remoteSide': 'remote',
      'mappings.placeholder': 'Absolute path of a local folder…',
      'mappings.map': 'Map to folder',
      'mappings.dismiss': 'Dismiss',
      'mappings.from': 'from',
      'pair.title': 'Pair another DSH device',
      'pair.hostCard': 'Show a pairing code (I am the host)',
      'pair.hostDesc': 'Let the other device connect to this one. The code lives 2 minutes.',
      'pair.hostAction': 'Create a code',
      'pair.joinCard': 'Enter a pairing code (join a device)',
      'pair.joinDesc': 'Use the code the other device is showing.',
      'pair.joinAction': 'Enter pairing details',
      'pair.expiresIn': 'Expires in',
      'pair.expired': 'Expired — create a new code',
      'pair.regenerate': 'New code',
      'pair.address': 'Peer address (with port)',
      'pair.code': 'Pairing code',
      'pair.connect': 'Connect',
      'pair.connecting': 'Connecting…',
      'pair.success': 'Paired. The device joined your peer list.',
      'pair.share': 'Bind share',
      'pair.sharePlaceholder': 'Choose a shared workspace…',
      'pair.chooseFirst': 'Choose a share before creating a pairing code.',
      'pair.noShares': 'No shares yet. Register one from a workspace first.',
      'pair.ownFingerprint': 'This device account fingerprint',
      'pair.peerFingerprint': 'Peer account fingerprint',
      'pair.fingerprintHint': 'Same-account devices compare fingerprints to verify identity; account IDs stay local.',
      'pair.deviceOnly': 'Pairing applies to devices only; choose sync folders in Shares / Peers afterward.',
      'pair.verifyTitle': 'Same-account check (optional)',
      'pair.verifyDesc': 'Only devices signed in to the same DeepSeek account may pair; reuses your DSH sign-in.',
      'pair.accountSignedIn': 'Signed in to DeepSeek',
      'pair.accountSignedOut': 'DSH does not report a signed-in DeepSeek account (device pairing still works)',
      'pair.accountUnavailable': 'This host cannot inspect DeepSeek account state (same-account check unavailable)',
      'pair.listenOff': 'LAN listening is off by default; turn it on to let another device connect by pairing code.',
      'pair.enableListen': 'Enable LAN pairing',
      'status.accountSignedIn': 'DeepSeek signed in',
      'group.addSub': 'Add subgroup',
      'group.color': 'Color',
      'group.orderUp': 'Move up',
      'group.orderDown': 'Move down',
      'pair.listenAt': 'This device listens at',
      'error.rpc-unavailable': 'This page is not connected to DSH, so the command never arrived.',
      'error.generic': 'The action did not complete',
      'sidebar.title': 'Workspaces',
      'sidebar.search': 'Search workspaces and sessions',
      'sidebar.searchPlaceholder': 'Search workspaces, session titles or IDs',
      'sidebar.closeSearch': 'Close search',
      'sidebar.addWorkspace': 'Add workspace',
      'sidebar.more': 'More options',
      'sidebar.loading': 'Loading…',
      'sidebar.loadingGroups': 'Loading groups…',
      'sidebar.groupUnavailable': 'Groups are unavailable; showing workspaces ungrouped.',
      'sidebar.groupStale': 'Group sync is interrupted; showing the last saved groups.',
      'sidebar.retry': 'Retry',
      'sidebar.showArchived': 'Show archived sessions',
      'sidebar.useNative': 'Restore native sidebar',
      'sidebar.enableGrouped': 'Enable grouped sidebar',
      'sidebar.takeoverLabel': 'Grouped sidebar',
      'sidebar.newSessionIn': 'New session in this workspace',
      'sidebar.moreFor': 'More workspace actions',
      'sidebar.groupingFor': 'Move to group…',
      'sidebar.back': 'Back',
      'sidebar.noGroup': 'Ungrouped',
      'sidebar.newGroup': 'New group and move here…',
      'sidebar.newGroupPrompt': 'New group name',
      'sidebar.groupCreated': 'New group created and workspace assigned',
      'sidebar.renameWorkspace': 'Rename workspace…',
      'sidebar.renamePrompt': 'New workspace name',
      'sidebar.revealWorkspace': 'Show in file manager',
      'sidebar.archiveAllSessions': 'Archive all sessions',
      'sidebar.archiveAllDone': 'All sessions in this workspace archived',
      'sidebar.archiveAllUnavailable': 'This host cannot archive all workspace sessions',
      'sidebar.archiveAllActive': 'Active sessions were not archived; stop or pause running sessions first',
      'sidebar.registerShare': 'Register as share',
      'sidebar.shareRegistered': 'Registered as a share',
      'sidebar.syncNow': 'Sync now',
      'sidebar.syncPaused': 'Sync paused',
      'sidebar.syncMustResume': 'Resume sync first',
      'sidebar.syncBusy': 'A sync pass is already running; try again shortly',
      'sidebar.syncing': 'Syncing…',
      'sidebar.synced': 'Sync pass finished',
      'sidebar.syncEngineOff': 'The sync engine is disabled',
      'sidebar.pauseSync': 'Pause sync',
      'sidebar.resumeSync': 'Resume sync',
      'sidebar.deleteWorkspace': 'Delete workspace…',
      'sidebar.deleteBlocked': 'Remove the share registration in Relay first',
      'sidebar.deleteWorkspaceConfirm': 'Unregister this workspace from DSH? Its folder, files and sessions are kept.',
      'sidebar.workspaceDeleted': 'Workspace unregistered',
      'sidebar.noSessions': 'No sessions yet',
      'sidebar.noWorkspaces': 'No workspaces yet. Use + to add one.',
      'sidebar.noMatches': 'No matching workspaces or sessions',
      'sidebar.unassigned': 'Not in a workspace',
      'sidebar.moreSessions': '{count} earlier sessions',
      'sidebar.newSession': 'New session',
      'sidebar.untitled': 'Untitled session',
      'sidebar.running': 'Running',
      'sidebar.archived': 'Archived; cannot be opened directly',
      'sidebar.openFailed': 'Could not open the session',
      'sidebar.crashed': 'The grouped sidebar failed to render and the native sidebar was restored.',
      'sidebar.pinned': 'Pinned',
      'sessionMenu.more': 'More session actions',
      'sessionMenu.pin': 'Pin session',
      'sessionMenu.unpin': 'Unpin session',
      'sessionMenu.rename': 'Rename session…',
      'sessionMenu.renameTitle': 'Rename session',
      'sessionMenu.nameLabel': 'Session name',
      'sessionMenu.markRead': 'Mark as read',
      'sessionMenu.markUnread': 'Mark as unread',
      'sessionMenu.fork': 'Fork session',
      'sessionMenu.copyId': 'Copy Session ID',
      'sessionMenu.copied': 'Session ID copied',
      'sessionMenu.copyFailed': 'Could not copy the Session ID',
      'sessionMenu.openFolder': 'Open local workspace folder',
      'sessionMenu.shared': 'Registered as a share',
      'sessionMenu.noWorkspace': 'No workspace',
      'sessionMenu.noFolder': 'Workspace folder unavailable',
      'sessionMenu.openFailed': 'Could not open the local workspace folder',
      'sessionMenu.openUnavailable': 'This environment cannot open a local folder',
      'sessionMenu.archive': 'Archive session',
      'sessionMenu.unarchive': 'Unarchive session',
      'sessionMenu.archiveTitle': 'Archive this session?',
      'sessionMenu.archiveRunning': 'This session still has running activity. Confirming stops that activity and archives it; you can unarchive it later from “Show archived sessions”.',
      'sessionMenu.archiveConfirm': 'Stop and archive',
      'sessionMenu.archived': 'Session archived',
      'sessionMenu.unarchived': 'Session unarchived',
      'sessionMenu.pinned': 'Session pinned',
      'sessionMenu.unpinned': 'Session unpinned',
      'sessionMenu.forked': 'Forked session created',
      'sessionMenu.renamed': 'Session renamed',
      'sessionMenu.markedRead': 'Marked as read',
      'sessionMenu.markedUnread': 'Marked as unread',
      'sessionMenu.failed': 'The session action did not complete',
      'sessionMenu.archiveUnavailable': 'This host does not support archiving sessions',
      'sessionMenu.forkUnavailable': 'This host does not support forking sessions',
      'dialog.confirm': 'Confirm',
      'dialog.close': 'Close dialog',
      'group.childName': 'Subgroup name',
      'group.newChild': 'New subgroup…',
      'group.addChild': 'New subgroup…',
      'group.childCreated': 'Subgroup created',
      'group.newChildAndAssign': 'New subgroup and move in…',
      'group.newRootAndAssign': 'New group and move in…',
      'group.move': 'Move to…',
      'group.moveTitle': 'Move group to…',
      'group.moveRoot': 'Move to top level',
      'group.moveToGroup': 'Move to group…',
      'group.moved': 'Group moved',
      'group.registerShare': 'Register as share',
      'group.registerOverlap': 'The candidate folder overlaps an existing share. Resolve that share registration first.',
      'group.deleteDetail': 'Delete this group? Child groups move up, workspaces become ungrouped, shares unbound; folders stay.',
      'group.actions': 'Group actions',
      'group.noParents': 'No other parent group is available',
      'group.pickerLabel': 'Choose a logical group',
      'group.unnamed': 'A group name is required',
      'sessionMenu.archiveDetail': 'This session still has running activity. Confirming stops that activity and archives it; you can unarchive it later from “Show archived sessions”.',
      'viewOptions.label': 'View options',
      'viewOptions.groupBy': 'Group by',
      'viewOptions.groupWorkspace': 'Workspace',
      'viewOptions.groupWorkspaceTree': 'Workspace tree',
      'viewOptions.groupFlat': 'Flat list',
      'viewOptions.orderBy': 'Sort by',
      'viewOptions.orderManual': 'Manual',
      'viewOptions.orderUpdated': 'Recently updated',
      'viewOptions.filterBy': 'Archived sessions',
      'viewOptions.hideArchived': 'Hide archived',
      'viewOptions.showArchived': 'Show archived',
      'viewOptions.onlyArchived': 'Only archived',
      'viewOptions.kyoki': 'Kyoki workstation — Enable grouped sidebar',
      'parent.addWorkspace': 'Add parent workspace',
      'parent.addGroup': 'Add parent logical group',
      'parent.newGroupTitle': 'New parent logical group',
      'parent.groupName': 'Parent group name',
      'parent.addedGroup': 'Parent group added',
      'parent.addedWorkspace': 'Parent workspace added',
      'parent.workspaceExists': 'The parent folder is already a workspace',
      'parent.workspacePartial': 'The parent folder is now a workspace, but grouping failed; assign its group in the management panel.',
      'parent.noParentPath': 'The parent is already a filesystem root; no parent workspace can be added',
      'parent.createFailed': 'Could not add the parent workspace',
      'drag.hintWorkspace': 'Long-press a workspace and drag it onto a group to move it',
      'drag.hintGroup': 'Long-press a group to reparent it, move it into another group, or reorder siblings',
      'drag.pickupWorkspace': 'Dragging workspace {name}',
      'drag.pickupGroup': 'Dragging group {name}',
      'drag.gripWorkspace': 'Drag to move workspace {name}',
      'drag.gripGroup': 'Drag to move group {name}',
      'drag.dropGroup': 'Move to group: {name}',
      'drag.dropWorkspace': 'Move to the group containing {name}',
      'drag.dropUngroup': 'Move out to Ungrouped',
      'drag.intoGroup': 'Make a child of {name}',
      'drag.beforeGroup': 'Move before {name}',
      'drag.afterGroup': 'Move after {name}',
      'drag.dropRoot': 'Move to the end of the top level',
      'drag.invalid': 'This target cannot accept the drop',
      'drag.cancel': 'Drag cancelled',
      'drag.done': 'Grouping updated',
      'drag.ungrouped': 'Ungrouped',
      'drag.groupMoveHint': 'Drag a group onto another group to nest it',
      'drag.rootZone': 'Drop here to move to the end of the top level',
      'drag.ungroupZone': 'Drop here to move out (Ungrouped)',
      'group.previewRoot': 'Ungrouped',
      'scope.title': 'Session sync scope',
      'scope.files': 'Sync workspace files only',
      'scope.all': 'Sync all sessions in this workspace',
      'scope.selected': 'Partial sync (choose sessions)',
      'scope.saveSelected': 'Save selected sessions',
      'scope.unavailable': 'Session sync needs a LAN share bound to one workspace; group shares and other transports sync files only.',
      'scope.noSessions': 'This workspace has no sessions yet',
      'scope.live': 'Running; will sync after it finishes',
      'scope.note': 'First sync creates and archives a peer DSH session; later updates only archive, and forks need a choice.',
      'scope.status': 'Session sync status',
      'mapping.title': 'Sync mappings',
      'mapping.groups': 'Remote logical group → local group',
      'mapping.groupNameLocal': 'Keep local group name',
      'mapping.groupNameRemote': 'Follow remote name (local display alias only)',
      'mapping.newGroup': 'Create local group with the same name',
      'mapping.workspaces': 'Remote workspace directory → local directory',
      'mapping.relative': 'Relative directory',
      'mapping.leaf': 'Physical leaf name',
      'mapping.pickWorkspace': 'Choose local workspace…',
      'mapping.map': 'Map to this workspace',
      'mapping.ignore': 'Ignore',
      'mapping.ignored': 'Ignored',
      'mapping.linked': 'Linked',
      'mapping.pending': 'Pending',
      'mapping.none': 'No peer mapping offers yet; they appear after a metadata sync.',
      'mapping.noLeak': 'Absolute paths stay local; peers only see relative directories and real leaf names.',
    }

    // ------------------------------------------------------------------ rpc
    let rpcCall = null
    function remote(endpoint, args) {
      if (typeof rpcCall !== 'function') {
        const error = new Error('rpc-unavailable')
        error.code = 'rpc-unavailable'
        return Promise.reject(error)
      }
      let pending
      try {
        pending = rpcCall('/api', NS + '/' + endpoint, { args: args || {} })
      } catch (error) {
        return Promise.reject(error)
      }
      return Promise.resolve(pending).then((envelope) => {
        if (!envelope || envelope.ok !== true) {
          const raw = envelope && envelope.error !== undefined
            ? String(envelope.error.message !== undefined ? envelope.error.message : envelope.error)
            : 'remote call failed'
          const error = new Error(raw.replace(/^relay:\s*/, ''))
          error.code = raw
          throw error
        }
        return envelope.value
      })
    }

    let t = (key) => key

    function describeError(error) {
      const text = String(error && error.message ? error.message : error)
      if (text === 'rpc-unavailable') return t('error.rpc-unavailable')
      return `${t('error.generic')}: ${text}`
    }

    function formatWhen(ms) {
      if (!ms) return t('status.never')
      try {
        return new Date(ms).toLocaleString()
      } catch {
        return String(ms)
      }
    }

    function formatSize(bytes) {
      const value = Number(bytes || 0)
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
      return `${(value / (1024 * 1024)).toFixed(1)} MB`
    }

    // ----------------------------------------------------------------- style
    const CSS = `
.kwr-root{padding:16px 18px 28px;max-width:1200px;margin:0 auto;color:var(--dsw-alias-label-primary,#e6e8ea);font-size:13px;line-height:1.55}
.kwr-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.kwr-title{font-size:17px;font-weight:650;margin:0}
.kwr-chips{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto;align-items:center}
.kwr-chip{padding:2px 9px;border-radius:999px;font-size:11px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.07));color:var(--dsw-alias-label-secondary,#9aa4b2);border:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.12));white-space:nowrap}
.kwr-switch-chip{display:inline-flex;align-items:center;gap:6px;padding:2px 6px 2px 9px}
.kwr-chip--ok{color:var(--dsw-alias-state-success-primary,#2ea043)}
.kwr-chip--warn{color:var(--dsw-alias-state-warn-primary,#d29922)}
.kwr-layout{display:grid;grid-template-columns:minmax(260px,320px) 1fr;gap:14px;align-items:start}
@media (max-width:760px){.kwr-layout{grid-template-columns:1fr}}
.kwr-tree{background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.05));border:0.5px solid var(--dsw-alias-border-l1,rgba(255,255,255,.09));border-radius:var(--dsw-radius-md,10px);padding:6px;max-height:72vh;overflow:auto}
.kwr-tree-section{font-size:11px;font-weight:700;letter-spacing:.06em;color:var(--dsw-alias-label-secondary,#9aa4b2);padding:8px 8px 4px;text-transform:uppercase}
.kwr-node{display:flex;align-items:center;gap:6px;min-height:28px;padding:2px 6px;border-radius:7px;cursor:pointer;outline:none}
.kwr-node:hover{background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.07))}
.kwr-node:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b6fe0));outline-offset:-2px}
.kwr-node.is-selected{background:var(--dsw-alias-bg-overlay,rgba(255,255,255,.12))}
.kwr-chev{width:16px;flex:none;text-align:center;color:var(--dsw-alias-label-tertiary,#81858c);font-size:10px;transition:transform .12s}
.kwr-chev.is-open{transform:rotate(90deg)}
.kwr-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary,#81858c)}
.kwr-dot--ok{background:var(--dsw-alias-state-success-primary,#2ea043)}
.kwr-dot--warn{background:var(--dsw-alias-state-warn-primary,#d29922)}
.kwr-dot--err{background:var(--dsw-alias-state-error-primary,#e5484d)}
.kwr-node-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12.5px}
.kwr-node-title--group{font-weight:650}
.kwr-node--root{margin-top:2px}
.kwr-node--root .kwr-node-title{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-secondary,#9aa4b2)}
.kwr-badge{font-size:10px;padding:1px 6px;border-radius:999px;flex:none;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.08));color:var(--dsw-alias-label-secondary,#9aa4b2);border:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.12))}
.kwr-badge--sync{color:var(--dsw-alias-state-success-primary,#2ea043)}
.kwr-badge--exclude{color:var(--dsw-alias-state-error-primary,#e5484d)}
.kwr-badge--pause{color:var(--dsw-alias-state-warn-primary,#d29922)}
.kwr-peerchip{font-size:10px;padding:1px 6px;border-radius:999px;flex:none;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.07));color:var(--dsw-alias-label-secondary,#9aa4b2);max-width:110px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kwr-node-actions{display:flex;gap:4px;flex:none;width:76px;justify-content:flex-end;align-items:center}
.kwr-icon-btn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#9aa4b2);cursor:pointer;font:inherit;font-size:12px;padding:2px 5px;border-radius:6px}
.kwr-icon-btn:hover{background:var(--dsw-alias-bg-overlay,rgba(255,255,255,.12));color:var(--dsw-alias-label-primary,#e6e8ea)}
.kwr-icon-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b6fe0))}
.kwr-icon-btn--danger:hover{color:var(--dsw-alias-state-error-primary,#e5484d)}
.kwr-detail{background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.05));border:0.5px solid var(--dsw-alias-border-l1,rgba(255,255,255,.09));border-radius:var(--dsw-radius-md,10px);padding:14px 16px;min-height:200px}
.kwr-detail h3{margin:0 0 10px;font-size:14px;font-weight:650}
.kwr-detail-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
.kwr-muted{color:var(--dsw-alias-label-tertiary,#81858c);font-size:12px}
.kwr-btn{border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06));color:var(--dsw-alias-label-primary,#e6e6e6);border-radius:8px;padding:5px 12px;font:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:background .15s,border-color .15s,opacity .15s}
.kwr-btn:hover:not(:disabled){background:var(--dsw-alias-bg-overlay,rgba(255,255,255,.12))}
.kwr-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b6fe0));outline-offset:2px}
.kwr-btn:disabled{opacity:.5;cursor:default}
.kwr-btn--primary{background:var(--dsw-alias-brand-primary,#2b5cff);border-color:transparent;color:var(--dsw-alias-label-primary-inverted,#fff)}
.kwr-btn--danger{color:var(--dsw-alias-state-error-primary,#e5484d)}
.kwr-select,.kwr-input{border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06));color:var(--dsw-alias-label-primary,#e6e6e6);border-radius:8px;padding:4px 8px;font:inherit;font-size:12px}
.kwr-input{flex:1;min-width:160px}
.kwr-select:focus-visible,.kwr-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b6fe0));outline-offset:-1px}
.kwr-threshold-control{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}
.kwr-threshold-step{width:26px;padding:3px 0;text-align:center}
.kwr-threshold-input{flex:none;width:54px;min-width:0;text-align:center;padding:3px 4px}
.kwr-switch{position:relative;width:32px;height:18px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16));background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.14));cursor:pointer;padding:0;flex:none}
.kwr-switch::after{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--dsw-alias-label-secondary,#9aa4b2);transition:left .15s,background .15s}
.kwr-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b6fe0));outline-offset:2px}
.kwr-switch.is-on{background:var(--dsw-alias-brand-primary,#2b5cff);border-color:transparent}
.kwr-switch.is-on::after{left:16px;background:var(--dsw-alias-label-primary-inverted,#fff)}
.kwr-alert{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:var(--dsw-radius-md,10px);font-size:12px;margin-bottom:10px}
.kwr-alert--error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 12%,transparent);color:var(--dsw-alias-state-error-primary,#e5484d)}
.kwr-alert--warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d29922) 12%,transparent);color:var(--dsw-alias-state-warn-primary,#d29922)}
.kwr-alert-text{flex:1;min-width:120px}
.kwr-banner{border-left:2px solid var(--dsw-alias-state-warn-primary,#d29922);background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.06));border-radius:8px;padding:10px 12px;margin-bottom:10px}
.kwr-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.07));word-break:break-all;user-select:all;white-space:normal;letter-spacing:.04em}
.kwr-pair-cards{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:6px 0 14px}
@media (max-width:560px){.kwr-pair-cards{grid-template-columns:1fr}}
.kwr-pair-card{display:flex;flex-direction:column;gap:8px;align-items:flex-start;text-align:left;padding:16px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.05));cursor:pointer;font:inherit;color:inherit}
.kwr-pair-card:hover{background:var(--dsw-alias-bg-overlay,rgba(255,255,255,.1));border-color:var(--dsw-alias-brand-primary,#2b5cff)}
.kwr-pair-card:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b6fe0))}
.kwr-pair-card strong{font-size:13.5px}
.kwr-pair-card span{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#81858c)}
.kwr-rule-group{display:flex;gap:6px;flex-wrap:wrap}
.kwr-rule-opt{border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06));color:var(--dsw-alias-label-secondary,#9aa4b2);border-radius:999px;padding:3px 12px;font:inherit;font-size:11.5px;cursor:pointer}
.kwr-rule-opt.is-active{background:var(--dsw-alias-brand-primary,#2b5cff);border-color:transparent;color:#fff}
`

    const SIDEBAR_CSS = `
.kwr-sb-root{display:flex;flex-direction:column;gap:2px;width:100%;min-width:0;flex:none;min-height:0;max-height:100cqh;color:var(--dsw-alias-label-primary,#e6e8ea);font-size:13px;position:relative}
.kwr-sb-toolbar{display:flex;align-items:center;gap:4px;height:36px;padding:0 1px 0 8px;flex:none}
.kwr-sb-heading{flex:1;min-width:0;font-size:11px;font-weight:650;letter-spacing:.05em;text-transform:uppercase;color:var(--dsw-alias-label-secondary,#9aa4b2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kwr-sb-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#9aa4b2);cursor:pointer;flex:none;padding:0}
.kwr-sb-iconbtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14));color:var(--dsw-alias-label-primary,#e6e8ea)}
.kwr-sb-iconbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:-2px}
.kwr-sb-iconbtn:disabled{opacity:.45;cursor:default}
.kwr-sb-search{flex:1;min-width:0;height:26px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));border-radius:7px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.08));color:var(--dsw-alias-label-primary,#e6e8ea);font:inherit;font-size:12px;padding:3px 8px}
.kwr-sb-search:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:-1px}
.kwr-sb-list{display:flex;flex-direction:column;gap:2px;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:2px 0 8px;scrollbar-gutter:stable}
.kwr-sb-row{display:flex;align-items:center;gap:2px;min-height:32px;box-sizing:border-box;padding-left:calc(var(--kwr-depth,0) * 7px + 1px);padding-right:2px;border-radius:7px;color:var(--dsw-alias-label-primary,#e6e8ea);position:relative}
.kwr-sb-row[data-clickable=true]:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14))}
 .kwr-sb-main{flex:1;min-width:0;min-height:32px;display:flex;align-items:center;gap:6px;background:transparent;border:0;border-radius:7px;color:inherit;font:inherit;text-align:left;padding:0 4px 0 0;cursor:pointer}
.kwr-sb-main:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:-2px}
.kwr-sb-chev{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-secondary,#9aa4b2);transition:transform .12s ease}
.kwr-sb-chev[data-open=true]{transform:rotate(90deg)}
.kwr-sb-chev[data-empty=true]{opacity:.3}
.kwr-sb-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-label-secondary,#81858c)}
.kwr-sb-folder{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary,#9aa4b2)}
.kwr-sb-branch{display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;flex:none;color:var(--dsw-alias-label-secondary,#9aa4b2);opacity:.85}
.kwr-sb-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px;line-height:20px}
.kwr-sb-group-row .kwr-sb-group-title{font-weight:600}
.kwr-sb-workspace-row .kwr-sb-workspace-title{font-weight:400}
.kwr-sb-bucket-row{color:var(--dsw-alias-label-secondary,#9aa4b2)}
.kwr-sb-bucket-mark{display:inline-block;width:10px;height:2px;border-radius:1px;flex:none;background:currentColor;opacity:.55}
.kwr-sb-bucket-title{font-size:12px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-secondary,#9aa4b2)}
.kwr-sb-count{flex:none;font-size:11px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#9aa4b2);opacity:.8}
.kwr-sb-actions{display:flex;align-items:center;gap:1px;flex:none;width:0;overflow:hidden;opacity:0;pointer-events:none;transition:opacity .12s ease}
.kwr-sb-row:hover>.kwr-sb-actions,.kwr-sb-row:focus-within>.kwr-sb-actions,.kwr-sb-row[data-menu-open=true]>.kwr-sb-actions{width:auto;opacity:1;pointer-events:auto}
.kwr-sb-row[data-menu-open=true]{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14))}
.kwr-sb-main:focus-visible~.kwr-sb-actions{opacity:1;pointer-events:auto}
.kwr-sb-session-label{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:20px}
.kwr-sb-run{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#2ea043);flex:none}
.kwr-sb-pin{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary,#9aa4b2)}
.kwr-sb-empty{margin:0;padding:5px 8px 5px 28px;color:var(--dsw-alias-label-secondary,#9aa4b2);font-size:12px}
.kwr-sb-state{margin:2px 4px;padding:6px 8px;border-radius:8px;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa4b2);background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.08))}
.kwr-sb-state--error{color:var(--dsw-alias-state-error-primary,#e5484d);border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 28%,transparent)}
.kwr-sb-state--ok{color:var(--dsw-alias-state-success-primary,#2ea043)}
.kwr-sb-state--info{color:var(--dsw-alias-label-secondary,#9aa4b2)}
.kwr-sb-state-row{display:flex;align-items:center;gap:6px;justify-content:space-between}
.kwr-sb-link{border:0;background:transparent;color:var(--dsw-alias-brand-primary,#4b83ff);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;padding:1px 4px;border-radius:5px;flex:none}
.kwr-sb-link:hover{text-decoration:underline}
.kwr-sb-link:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:1px}
.kwr-sb-control{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;box-sizing:border-box;margin:4px 2px 0;width:calc(100% - 4px);padding:5px 8px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.22));border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#9aa4b2);font:inherit;font-size:11.5px;cursor:pointer;text-align:left}
.kwr-sb-control:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12));color:var(--dsw-alias-label-primary,#e6e8ea)}
.kwr-sb-control:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:1px}
.kwr-sb-layer{position:fixed;z-index:10050;display:flex;align-items:flex-start;gap:6px;pointer-events:none}
.kwr-sb-layer>*{pointer-events:auto}
.kwr-sb-menu{position:relative;box-sizing:border-box;padding:4px;border-radius:10px;background:var(--dsw-alias-bg-overlay,#2a2d33);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));box-shadow:0 10px 30px rgba(0,0,0,.28);color:var(--dsw-alias-label-primary,#e6e8ea);overflow-y:auto;overscroll-behavior:contain;font-size:12.5px}
.kwr-sb-flyout{position:fixed;z-index:10055;box-sizing:border-box;padding:4px;border-radius:10px;background:var(--dsw-alias-bg-overlay,#2a2d33);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));box-shadow:0 10px 30px rgba(0,0,0,.28);color:var(--dsw-alias-label-primary,#e6e8ea);overflow-y:auto;overscroll-behavior:contain;font-size:12.5px;pointer-events:auto}
.kwr-sb-flyout-root{position:fixed;inset:0;z-index:10055;pointer-events:none}
.kwr-sb-flyout-root>.kwr-sb-flyout{pointer-events:auto}
.kwr-sb-mi{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;min-height:30px;padding:5px 8px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;line-height:1.4;text-align:left;cursor:pointer}
.kwr-sb-mi:hover:not(:disabled),.kwr-sb-mi:focus-visible{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.18));outline:none}
.kwr-sb-mi:disabled{opacity:.42;cursor:default}
.kwr-sb-mi[data-danger=true]{color:var(--dsw-alias-state-error-primary,#e5484d)}
.kwr-sb-mi-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-secondary,#9aa4b2)}
.kwr-sb-mi-label{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kwr-sb-mi-meta{flex:none;max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-secondary,#9aa4b2);opacity:.85}
.kwr-sb-mi-check{flex:none;width:14px;text-align:center;color:var(--dsw-alias-brand-primary,#4b83ff)}
.kwr-sb-sep{height:1px;margin:4px 5px;background:var(--dsw-alias-border-l1,rgba(128,128,128,.22))}
.kwr-sb-subhead{padding:4px 8px 2px;font-size:11px;font-weight:650;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary,#9aa4b2)}
.kwr-sb-archive{padding:2px 0 18px}
.kwr-sb-archive-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.kwr-sb-archive-head h3{margin:0;font-size:14px}
.kwr-sb-archive-grid{display:grid;grid-template-columns:minmax(230px,300px) 1fr;gap:12px;align-items:start}
.kwr-sb-archive-list{display:flex;flex-direction:column;gap:2px;max-height:62vh;overflow-y:auto}
.kwr-sb-archive-row{display:flex;align-items:center;gap:6px;width:100%;min-height:30px;box-sizing:border-box;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary,#e6e8ea);font:inherit;font-size:12.5px;text-align:left;padding:3px 8px;cursor:pointer}
.kwr-sb-archive-row:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14))}
.kwr-sb-archive-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:-2px}
.kwr-sb-archive-row[data-selected=true]{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.2));font-weight:600}
.kwr-sb-archive-label{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kwr-sb-archive-detail{border-left:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));padding-left:12px;min-width:0}
.kwr-sb-archive-sub{font-size:11px;font-weight:650;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary,#9aa4b2);margin:8px 0 4px}
@media (max-width:760px){.kwr-sb-archive-grid{grid-template-columns:1fr}.kwr-sb-archive-detail{border-left:0;padding-left:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));padding-top:10px}}
.kwr-sb-session-row{display:flex;align-items:center;gap:1px;min-height:30px;border-radius:7px;color:var(--dsw-alias-label-secondary,#b5b9c0);font-weight:300;position:relative;padding-right:2px}
.kwr-sb-session-row:hover,.kwr-sb-session-row:focus-within,.kwr-sb-session-row[data-menu-open=true]{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14));color:var(--dsw-alias-label-primary,#e6e8ea)}
.kwr-sb-session-row[data-selected=true]{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.18));color:var(--dsw-alias-label-primary,#e6e8ea);font-weight:550}
.kwr-sb-session-row[data-archived=true]{opacity:.62}
.kwr-sb-session-main{display:flex;align-items:center;gap:6px;flex:1;min-width:0;min-height:30px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;font-size:13px;text-align:left;padding:0 4px 0 21px;cursor:pointer}
.kwr-sb-session-main:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:-2px}
.kwr-sb-session-row[data-archived=true] .kwr-sb-session-main{cursor:default}
.kwr-sb-session-actions{display:flex;align-items:center;gap:1px;flex:none;width:0;overflow:hidden;opacity:0;pointer-events:none;transition:opacity .12s ease}
.kwr-sb-session-row:hover>.kwr-sb-session-actions,.kwr-sb-session-row:focus-within>.kwr-sb-session-actions,.kwr-sb-session-row[data-menu-open=true]>.kwr-sb-session-actions{width:auto;opacity:1;pointer-events:auto}
.kwr-sb-session-actions .kwr-sb-iconbtn{width:28px;height:28px}
.kwr-sb-session-rest{display:inline-flex;align-items:center;gap:6px;flex:none}
.kwr-sb-modal-backdrop{position:fixed;inset:0;z-index:10060;background:rgba(0,0,0,.38);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box}
.kwr-sb-modal{width:min(420px,100%);box-sizing:border-box;background:var(--dsw-alias-bg-overlay,#2a2d33);color:var(--dsw-alias-label-primary,#e6e8ea);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:12px;box-shadow:0 16px 46px rgba(0,0,0,.34);padding:16px}
.kwr-sb-modal h4{margin:0 0 8px;font-size:14px;font-weight:650}
.kwr-sb-modal p{margin:0 0 10px;color:var(--dsw-alias-label-secondary,#9aa4b2);font-size:12.5px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
.kwr-sb-modal-input{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.1));color:var(--dsw-alias-label-primary,#e6e8ea);font:inherit;font-size:13px;padding:7px 9px;margin:2px 0 10px}
.kwr-sb-modal-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:-1px}
.kwr-sb-modal-error{color:var(--dsw-alias-state-error-primary,#e5484d);font-size:12px;margin:0 0 8px}
.kwr-sb-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.kwr-sb-inline{display:flex;align-items:center;gap:4px;margin:2px 3px 4px;padding:4px 6px;border-radius:8px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.1));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.24));box-sizing:border-box}
.kwr-sb-inline input{flex:1;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-primary,#e6e8ea);font:inherit;font-size:12.5px;padding:3px 4px;outline:none}
.kwr-sb-gp-add{margin-left:auto;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#9aa4b2);cursor:pointer;flex:none;padding:0}
.kwr-sb-gp-add:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.2));color:var(--dsw-alias-label-primary,#e6e8ea)}
.kwr-sb-gp-add:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:-2px}
.kwr-sb-gp-dot{width:8px;height:8px;border-radius:50%;flex:none}
.kwr-sb-gp-sub{color:var(--dsw-alias-label-secondary,#9aa4b2);font-size:11px}
.kwr-sb-ghost{position:fixed;z-index:10070;pointer-events:none;padding:5px 10px;border-radius:8px;background:var(--dsw-alias-bg-overlay,#2a2d33);color:var(--dsw-alias-label-primary,#e6e8ea);border:1px solid var(--dsw-alias-brand-primary,#3b6fe0);box-shadow:0 8px 22px rgba(0,0,0,.28);font-size:12px;font-weight:600;max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kwr-sb-dragging{user-select:none!important;-webkit-user-select:none!important}
.kwr-sb-dragging *{cursor:grabbing!important}
.kwr-sb-grip{touch-action:none;cursor:grab;position:relative;z-index:1}
.kwr-sb-row>.kwr-sb-grip{width:18px}
.kwr-sb-row>.kwr-sb-grip::before{content:"";position:absolute;inset:0 -3px}
.kwr-sb-group-row[data-depth-zero="true"]{padding-left:calc(var(--kwr-depth,0) * 7px + 4px)}
.kwr-sb-row[data-recency]{transition:background-color .16s ease,box-shadow .16s ease;--kwr-rec-edge:rgba(160,180,200,.1)}
.kwr-sb-row[data-recency="0"]{--kwr-rec-edge:rgba(190,225,255,.95)}
.kwr-sb-row[data-recency="1"]{--kwr-rec-edge:rgba(185,222,255,.93)}
.kwr-sb-row[data-recency="2"]{--kwr-rec-edge:rgba(178,218,255,.91)}
.kwr-sb-row[data-recency="3"]{--kwr-rec-edge:rgba(170,213,255,.88)}
.kwr-sb-row[data-recency="4"]{--kwr-rec-edge:rgba(162,208,250,.85)}
.kwr-sb-row[data-recency="5"]{--kwr-rec-edge:rgba(150,200,244,.82)}
.kwr-sb-row[data-recency="6"]{--kwr-rec-edge:rgba(138,190,236,.78)}
.kwr-sb-row[data-recency="7"]{--kwr-rec-edge:rgba(128,180,220,.72)}
.kwr-sb-row[data-recency="8"]{--kwr-rec-edge:rgba(120,170,205,.65)}
.kwr-sb-row[data-recency="9"]{--kwr-rec-edge:rgba(160,180,200,.16)}
.kwr-sb-row[data-recency]{background-color:transparent;color:var(--dsw-alias-label-primary,#e6e8ea)}
.kwr-sb-row[data-recency]>.kwr-sb-main{background:transparent;color:inherit}
.kwr-sb-row[data-recency]>.kwr-sb-actions .kwr-sb-iconbtn{color:inherit}
.kwr-sb-row[data-recency]:hover,.kwr-sb-row[data-recency][data-menu-open=true]{box-shadow:inset 0 0 0 1px var(--kwr-rec-edge)}
 @media (prefers-color-scheme:light){.kwr-sb-row[data-recency]{color:#0b1c2e}.kwr-sb-row[data-recency]:hover,.kwr-sb-row[data-recency][data-menu-open=true]{box-shadow:inset 0 0 0 1px rgba(7,27,46,.45)}}

/* 0.9.4: 16 age bands tint only the leading wash; text keeps theme contrast. */
.kwr-sb-row[data-recency]{position:relative;isolation:isolate;background-color:transparent;color:var(--dsw-alias-label-primary,#e6e8ea);overflow:visible}
.kwr-sb-row[data-recency]::before{content:"";position:absolute;left:0;top:2px;bottom:2px;width:var(--kwr-rec-w,50%);border-radius:7px 0 0 7px;pointer-events:none;z-index:-2;background:linear-gradient(90deg,rgba(var(--kwr-rec-rgb),var(--kwr-rec-a)) 0%,rgba(var(--kwr-rec-rgb),calc(var(--kwr-rec-a) * .5)) 55%,rgba(var(--kwr-rec-rgb),0) 100%)}
.kwr-sb-row[data-recency="0"]{--kwr-rec-rgb:38,112,255;--kwr-rec-a:0.520}
.kwr-sb-row[data-recency="1"]{--kwr-rec-rgb:42,132,255;--kwr-rec-a:0.496}
.kwr-sb-row[data-recency="2"]{--kwr-rec-rgb:47,151,255;--kwr-rec-a:0.472}
.kwr-sb-row[data-recency="3"]{--kwr-rec-rgb:56,169,250;--kwr-rec-a:0.448}
.kwr-sb-row[data-recency="4"]{--kwr-rec-rgb:72,184,246;--kwr-rec-a:0.424}
.kwr-sb-row[data-recency="5"]{--kwr-rec-rgb:92,197,241;--kwr-rec-a:0.400}
.kwr-sb-row[data-recency="6"]{--kwr-rec-rgb:112,207,236;--kwr-rec-a:0.376}
.kwr-sb-row[data-recency="7"]{--kwr-rec-rgb:132,214,231;--kwr-rec-a:0.352}
.kwr-sb-row[data-recency="8"]{--kwr-rec-rgb:149,218,227;--kwr-rec-a:0.328}
.kwr-sb-row[data-recency="9"]{--kwr-rec-rgb:166,222,226;--kwr-rec-a:0.304}
.kwr-sb-row[data-recency="10"]{--kwr-rec-rgb:180,225,228;--kwr-rec-a:0.280;--kwr-rec-edge:rgba(154,178,200,.15)}
.kwr-sb-row[data-recency="11"]{--kwr-rec-rgb:192,228,232;--kwr-rec-a:0.256;--kwr-rec-edge:rgba(152,176,198,.14)}
.kwr-sb-row[data-recency="12"]{--kwr-rec-rgb:204,232,236;--kwr-rec-a:0.232;--kwr-rec-edge:rgba(150,174,196,.13)}
.kwr-sb-row[data-recency="13"]{--kwr-rec-rgb:215,236,241;--kwr-rec-a:0.208;--kwr-rec-edge:rgba(148,172,194,.12)}
.kwr-sb-row[data-recency="14"]{--kwr-rec-rgb:225,240,245;--kwr-rec-a:0.184;--kwr-rec-edge:rgba(146,170,192,.11)}
.kwr-sb-row[data-recency="15"]{--kwr-rec-rgb:234,244,250;--kwr-rec-a:0.160;--kwr-rec-edge:rgba(144,168,190,.10)}
/* Container rows (logical groups + workspaces) use a warm amber/bronze ramp; sessions keep the blue ramp. Same HSL lightness progression as blue; alpha is 0.75x the blue ladder to keep dark-theme text contrast (fallback "adjust alpha first"). */
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="0"]{--kwr-rec-rgb:224,167,70;--kwr-rec-a:0.390}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="1"]{--kwr-rec-rgb:222,168,75;--kwr-rec-a:0.372}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="2"]{--kwr-rec-rgb:221,170,81;--kwr-rec-a:0.354}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="3"]{--kwr-rec-rgb:219,171,87;--kwr-rec-a:0.336}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="4"]{--kwr-rec-rgb:220,175,99;--kwr-rec-a:0.318}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="5"]{--kwr-rec-rgb:220,181,113;--kwr-rec-a:0.300}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="6"]{--kwr-rec-rgb:222,187,126;--kwr-rec-a:0.282}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="7"]{--kwr-rec-rgb:223,193,140;--kwr-rec-a:0.264}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="8"]{--kwr-rec-rgb:225,198,151;--kwr-rec-a:0.246}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="9"]{--kwr-rec-rgb:227,204,165;--kwr-rec-a:0.228}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="10"]{--kwr-rec-rgb:230,211,178;--kwr-rec-a:0.210}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="11"]{--kwr-rec-rgb:233,218,191;--kwr-rec-a:0.192}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="12"]{--kwr-rec-rgb:236,224,204;--kwr-rec-a:0.174}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="13"]{--kwr-rec-rgb:240,231,216;--kwr-rec-a:0.156}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="14"]{--kwr-rec-rgb:244,237,226;--kwr-rec-a:0.138}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency="15"]{--kwr-rec-rgb:248,243,236;--kwr-rec-a:0.120}
:is(.kwr-sb-group-row,.kwr-sb-workspace-row)[data-recency]{--kwr-rec-edge:rgba(152,160,172,.55)}
.kwr-sb-row[data-recency]>.kwr-sb-main,.kwr-sb-row[data-recency]>.kwr-sb-session-main{background:transparent;color:inherit}
.kwr-sb-row[data-activity]{box-shadow:none;animation:none}
 .kwr-sb-row[data-activity]::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:-1}
 .kwr-sb-progress{position:absolute;left:3px;right:3px;bottom:1px;height:2px;border-radius:1px;pointer-events:none;background:linear-gradient(90deg, rgb(var(--kwr-rec-rgb)) var(--kwr-progress-pct,0%), rgba(var(--kwr-rec-rgb),.18) var(--kwr-progress-pct,0%))}
 .kwr-sb-row[data-activity="running"]::after{background:linear-gradient(90deg, rgba(var(--kwr-rec-rgb),0) 0%, rgba(var(--kwr-rec-rgb),.55) 50%, rgba(var(--kwr-rec-rgb),0) 100%);background-size:200% 100%;background-repeat:no-repeat;box-shadow:inset 4px 0 0 rgb(var(--kwr-rec-rgb));animation:kwr-halo-surge 2.3s linear infinite}
  .kwr-sb-row[data-activity="completed"]::after{background:linear-gradient(90deg, rgba(var(--kwr-rec-rgb),0) 0%, rgba(var(--kwr-rec-rgb),.55) 50%, rgba(var(--kwr-rec-rgb),0) 100%);background-size:200% 100%;background-repeat:no-repeat;animation:kwr-halo-sweep .6s ease-in-out 5 forwards}
 @keyframes kwr-halo-surge{0%{background-position:200% 0}100%{background-position:-100% 0}}
 @keyframes kwr-halo-sweep{0%{background-position:200% 0}100%{background-position:-100% 0}}
@media (prefers-color-scheme:light){.kwr-sb-row[data-recency]{color:var(--dsw-alias-label-primary,#111827)}}
 @media (prefers-reduced-motion:reduce){.kwr-sb-row[data-activity]::after{animation:none;background:none}.kwr-sb-row[data-activity="running"]::after{box-shadow:inset 5px 0 0 rgb(var(--kwr-rec-rgb))}.kwr-sb-row[data-activity="completed"]::after{box-shadow:inset 4px 0 0 rgb(var(--kwr-rec-rgb))}}
.kwr-sb-row[data-drop=into],.kwr-sb-session-row[data-drop=into]{outline:2px solid var(--dsw-alias-brand-primary,#3b6fe0);outline-offset:-2px;background:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b6fe0) 14%,transparent)}
.kwr-sb-row[data-drop=before]{box-shadow:inset 0 2px 0 var(--dsw-alias-brand-primary,#3b6fe0)}
.kwr-sb-row[data-drop=after]{box-shadow:inset 0 -2px 0 var(--dsw-alias-brand-primary,#3b6fe0)}
.kwr-sb-row[data-drop=invalid]{opacity:.55}
.kwr-sb-row[data-drag-source=true]{opacity:.42}
.kwr-sb-dropzone{display:flex;align-items:center;justify-content:center;gap:6px;margin:6px 4px;padding:7px 8px;border-radius:8px;border:1px dashed var(--dsw-alias-border-l2,rgba(128,128,128,.35));font-size:11.5px;color:var(--dsw-alias-label-secondary,#9aa4b2);text-align:center}
.kwr-sb-dropzone[data-drop=into]{border-style:solid;border-color:var(--dsw-alias-brand-primary,#3b6fe0);color:var(--dsw-alias-label-primary,#e6e8ea);background:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b6fe0) 14%,transparent)}
.kwr-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media (hover:none){.kwr-sb-actions,.kwr-sb-session-actions{width:auto;opacity:1;pointer-events:auto}.kwr-sb-actions .kwr-sb-iconbtn:not(.kwr-sb-primary-action),.kwr-sb-session-actions .kwr-sb-iconbtn:not(.kwr-sb-primary-action){display:none}}
@media (prefers-reduced-motion:reduce){.kwr-sb-actions,.kwr-sb-session-actions,.kwr-sb-chev{transition:none}}
`

    function Styles() {
      return h('style', { dangerouslySetInnerHTML: { __html: CSS } })
    }

    function SidebarStyles() {
      return h('style', { dangerouslySetInnerHTML: { __html: SIDEBAR_CSS } })
    }

    // ----------------------------------------------------------- sidebar model
    // Pure derivations, also exposed through the module's test face. Native
    // workspace/session state is authoritative; the relay tree contributes only
    // grouping, colors, collapsed state and share mappings.
    function cleanTitle(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    function parseTimestamp(value) {
      const numeric = Number(value)
      if (Number.isFinite(numeric)) return Math.max(0, numeric)
      const parsed = typeof value === 'string' ? Date.parse(value) : NaN
      return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
    }

    function shortIdOf(sessionId) {
      const raw = String(sessionId || '')
      const withoutPrefix = raw.startsWith('session-') ? raw.slice('session-'.length) : raw
      const head = withoutPrefix.split('-')[0] || withoutPrefix
      return head.slice(0, 8)
    }

    function sessionTitleOf(summary, sessionId, blankLabel) {
      const title = cleanTitle(summary && summary.title)
      if (title) return title
      if (summary && summary.blank) return blankLabel || t('sidebar.newSession')
      return shortIdOf(sessionId)
    }

    function sessionTooltipOf(summary, sessionId, blankLabel) {
      return `${sessionTitleOf(summary, sessionId, blankLabel)} · ${String(sessionId)}`
    }

    function goalProgressOf(summary) {
      const projection = summary && summary.projectionValues && summary.projectionValues.goal
      const max = Number(projection && projection.goal && projection.goal.maxGoalRounds)
      if (!(max > 0)) return null
      const rawStarted = projection.roundsStarted
      if (rawStarted === null || rawStarted === undefined || rawStarted === '') return null
      const started = Number(rawStarted)
      if (!Number.isFinite(started)) return null
      return Math.min(1, Math.max(0, started / max))
    }

    function isWorkspaceArchiveActiveError(error) {
      return Boolean(error && (
        error.name === 'WorkspaceArchiveError'
        || error.name === 'WorkspaceActiveSessionsError'
        || error.code === 'workspace/sessions-active'
      ))
    }

    function pathBaseName(value) {
      const parts = String(value || '').replace(/[\\/]+$/, '').split(/[\\/]/)
      return parts[parts.length - 1] || ''
    }

    function normalizeWorkspacePath(value) {
      let p = String(value ?? '')
      if (/^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\]/.test(p)) p = p.replace(/\\/g, '/')
      return p.replace(/\/+$/g, '')
    }

    function workspaceParentPath(value) {
      const raw = String(value ?? '').trim()
      if (raw === '') return null
      // Windows drive path (canonical paths normally use backslashes).
      const drive = /^([A-Za-z]:)([\\/].*)?$/.exec(raw)
      if (drive) {
        const rest = String(drive[2] || '').replace(/^[\\/]+|[\\/]+$/g, '')
        if (rest === '') return null
        const parts = rest.split(/[\\/]+/).filter(Boolean)
        if (parts.length <= 1) return null
        return `${drive[1]}\\${parts.slice(0, -1).join('\\')}`
      }
      // UNC path: \\server\share\dir...; the share root has no parent to register.
      if (/^\\\\/.test(raw)) {
        const parts = raw.replace(/^\\+/, '').split(/\\+/).filter(Boolean)
        if (parts.length <= 3) return null
        return '\\\\' + parts.slice(0, -1).join('\\')
      }
      // POSIX absolute path.
      if (raw.startsWith('/')) {
        const parts = raw.split(/\/+/).filter(Boolean)
        if (parts.length <= 1) return null
        return '/' + parts.slice(0, -1).join('/')
      }
      return null
    }

    function nearestRegisteredWorkspaceAncestor(path, workspaces) {
      const child = normalizeWorkspacePath(path)
      if (child === '') return null
      let best = null
      let bestLength = -1
      for (const workspace of Array.isArray(workspaces) ? workspaces : []) {
        if (!workspace || typeof workspace.path !== 'string') continue
        const root = normalizeWorkspacePath(workspace.path)
        if (root === '' || root === child) continue
        if (child.startsWith(root + '/') && root.length > bestLength) {
          best = workspace
          bestLength = root.length
        }
      }
      return best ? best.workspaceId : null
    }

    function readCollapsedSet() {
      const fallback = new Set(['bucket:unassigned'])
      try {
        if (typeof localStorage === 'undefined') return fallback
        const raw = localStorage.getItem(COLLAPSED_KEY)
        if (!raw) return fallback
        const parsed = JSON.parse(raw)
        return new Set(Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string' && entry.startsWith('bucket:')) : [])
      } catch {
        return fallback
      }
    }

    function readOverflowExpandedSet() {
      try {
        if (typeof localStorage === 'undefined') return new Set()
        const raw = localStorage.getItem(OVERFLOW_EXPANDED_KEY)
        if (!raw) return new Set()
        const parsed = JSON.parse(raw)
        return new Set(Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string' && entry.startsWith('bucket:overflow:')) : [])
      } catch {
        return new Set()
      }
    }

    const LOCAL_PREFS_KEY = ['kwr', 'sidebar', 'localPrefs', 'v1'].join('.')
    const LOCAL_PREFS_EVENT = 'kwr-local-prefs-changed'
    function readLocalPrefs() {
      const base = { workspaceExpanded: {}, groupExpanded: {}, hiddenGroups: [], sidebarView: {} }
      try {
        if (typeof localStorage === 'undefined') return base
        const parsed = JSON.parse(localStorage.getItem(LOCAL_PREFS_KEY) || 'null')
        if (!parsed || typeof parsed !== 'object') return base
        return {
          workspaceExpanded: parsed.workspaceExpanded && typeof parsed.workspaceExpanded === 'object' ? parsed.workspaceExpanded : {},
          groupExpanded: parsed.groupExpanded && typeof parsed.groupExpanded === 'object' ? parsed.groupExpanded : {},
          hiddenGroups: Array.isArray(parsed.hiddenGroups) ? parsed.hiddenGroups.filter((id) => typeof id === 'string') : [],
          sidebarView: parsed.sidebarView && typeof parsed.sidebarView === 'object' ? parsed.sidebarView : {},
        }
      } catch { return base }
    }
    function writeLocalPrefs(patch) {
      const next = { ...readLocalPrefs(), ...patch }
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(next))
      } catch { /* private mode: state still lives for this page */ }
      try { if (typeof window !== 'undefined' && typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent(LOCAL_PREFS_EVENT)) } catch { /* noop */ }
      return next
    }
    /** Drop legacy explicit `true` expansion pins, keep deliberate `false` collapses. */
    function clearWorkspaceExpandedTrue(prefs) {
      const source = prefs && typeof prefs === 'object' && prefs.workspaceExpanded && typeof prefs.workspaceExpanded === 'object'
        ? prefs.workspaceExpanded
        : {}
      const workspaceExpanded = {}
      let changed = false
      for (const [workspaceId, value] of Object.entries(source)) {
        if (value === true) { changed = true; continue }
        if (value === false) { workspaceExpanded[workspaceId] = false; continue }
        changed = true
      }
      return { workspaceExpanded, changed }
    }
    const WORKSPACE_TRUE_CLEARED_KEY = `${LOCAL_PREFS_KEY}.trueCleared.v1`
    try {
      if (typeof localStorage !== 'undefined' && !localStorage.getItem(WORKSPACE_TRUE_CLEARED_KEY)) {
        const cleared = clearWorkspaceExpandedTrue(readLocalPrefs())
        if (cleared.changed) writeLocalPrefs({ workspaceExpanded: cleared.workspaceExpanded })
        localStorage.setItem(WORKSPACE_TRUE_CLEARED_KEY, JSON.stringify({ at: new Date().toISOString() }))
      }
    } catch { /* private mode: the cleanup retries on the next load */ }
    function useLocalPrefs() {
      const [prefs, setPrefs] = useState(readLocalPrefs)
      useEffect(() => {
        const sync = () => setPrefs(readLocalPrefs())
        window.addEventListener(LOCAL_PREFS_EVENT, sync)
        window.addEventListener('storage', sync)
        return () => { window.removeEventListener(LOCAL_PREFS_EVENT, sync); window.removeEventListener('storage', sync) }
      }, [])
      return [prefs, (patch) => { const next = writeLocalPrefs(patch); setPrefs(next); return next }]
    }

    function readSidebarPref() {
      try {
        if (typeof localStorage === 'undefined') return true
        return localStorage.getItem(SIDEBAR_PREF_KEY) !== '0'
      } catch {
        return true
      }
    }

    function writeSidebarPref(enabled) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(SIDEBAR_PREF_KEY, enabled ? '1' : '0')
      } catch { /* a locked-down browser keeps the in-memory choice */ }
    }

    function buildWorkspaceSidebarModel(input = {}) {
      const rawGroups = (Array.isArray(input.groups) ? input.groups : [])
        .filter((group) => group && typeof group.id === 'string' && group.id !== '' && !group.deleted)
      const groupIds = new Set(rawGroups.map((group) => group.id))
      const groups = [...rawGroups].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)
        || String(a.title || '').localeCompare(String(b.title || '')))
      const childrenOf = new Map()
      for (const group of groups) {
        const parent = group.parentId && group.parentId !== group.id && groupIds.has(group.parentId) ? group.parentId : null
        if (!childrenOf.has(parent)) childrenOf.set(parent, [])
        childrenOf.get(parent).push(group)
      }

      const workspaceGroups = input.workspaceGroups && typeof input.workspaceGroups === 'object' ? input.workspaceGroups : {}
      const nativeWorkspaces = Array.isArray(input.nativeWorkspaces) ? input.nativeWorkspaces : []
      const sessionsState = input.sessionsState || {}
      const byId = sessionsState.byId && typeof sessionsState.byId === 'object' ? sessionsState.byId : {}
      const ids = Array.isArray(sessionsState.ids) ? sessionsState.ids : []
      const archived = new Set(Array.isArray(input.archivedSessionIds) ? input.archivedSessionIds : [])
      const pinnedOrder = new Map((Array.isArray(input.pinnedSessionIds) ? input.pinnedSessionIds : [])
        .map((id, index) => [id, index]))
      const archivedFilter = ['default', 'show', 'only'].includes(input.archivedFilter) ? input.archivedFilter : (input.showArchived ? 'show' : 'default')
      const orderBy = input.orderBy === 'manual' ? 'manual' : 'updated'
      const nestWorkspaces = Boolean(input.nestWorkspaces)
      const blankLabel = input.blankLabel || t('sidebar.newSession')

      const ownerById = new Map()
      const manualRank = new Map()
      let manualIndex = 0
      for (const workspace of nativeWorkspaces) {
        if (!workspace || workspace.workspaceId === undefined || workspace.workspaceId === null) continue
        for (const sessionId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          if (!ownerById.has(sessionId)) ownerById.set(sessionId, workspace.workspaceId)
          if (!manualRank.has(sessionId)) manualRank.set(sessionId, manualIndex++)
        }
      }
      for (const sessionId of ids) if (!manualRank.has(sessionId)) manualRank.set(sessionId, manualIndex++)

      const rowFor = (sessionId) => {
        const summary = byId[sessionId]
        if (!summary) return null
        if (summary.origin === 'subagent' || summary.origin === 'side') return null
        const selected = Boolean(summary.retainedBy && Number(summary.retainedBy.mainView) > 0)
        if (summary.blank && !selected) return null
        const isArchived = archived.has(sessionId)
        if (archivedFilter === 'default' && isArchived) return null
        if (archivedFilter === 'only' && !isArchived) return null
        return {
          type: 'session',
          id: sessionId,
          label: sessionTitleOf(summary, sessionId, blankLabel),
          tooltip: sessionTooltipOf(summary, sessionId, blankLabel),
          running: Boolean(summary.running),
          archived: isArchived,
          pinned: pinnedOrder.has(sessionId),
          selected,
          blank: Boolean(summary.blank),
          updatedAt: parseTimestamp(summary.updatedAt),
          workspaceId: ownerById.get(sessionId) ?? null,
        }
      }
      const sortSessions = (rows) => rows.sort((a, b) => {
        const ap = a.pinned ? pinnedOrder.get(a.id) : Number.POSITIVE_INFINITY
        const bp = b.pinned ? pinnedOrder.get(b.id) : Number.POSITIVE_INFINITY
        if (ap !== bp) return ap - bp
        if (orderBy === 'manual') return (manualRank.get(a.id) ?? 0) - (manualRank.get(b.id) ?? 0) || (a.id < b.id ? -1 : 1)
        if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
      })

      const directWorkspaces = new Map()
      const workspaceNodes = []
      const nodeById = new Map()
      for (const workspace of nativeWorkspaces) {
        if (!workspace || workspace.workspaceId === undefined || workspace.workspaceId === null) continue
        const workspaceId = workspace.workspaceId
        const rows = []
        for (const sessionId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          if (ownerById.get(sessionId) !== workspaceId) continue
          const row = rowFor(sessionId)
          if (row) rows.push(row)
        }
        sortSessions(rows)
        const path = typeof workspace.path === 'string' ? workspace.path : ''
        const title = cleanTitle(workspace.title) || pathBaseName(path) || path || String(workspaceId)
        const rawGroup = workspaceGroups[workspaceId]
        const groupId = typeof rawGroup === 'string' && groupIds.has(rawGroup) ? rawGroup : null
        const node = {
          type: 'workspace', id: workspaceId, key: 'ws:' + workspaceId, title, path, sessions: rows,
          groupId, children: [], parentWorkspaceId: null,
        }
        workspaceNodes.push(node)
        nodeById.set(workspaceId, node)
      }
      for (const node of workspaceNodes) {
        if (!nestWorkspaces) continue
        const candidateId = nearestRegisteredWorkspaceAncestor(node.path, nativeWorkspaces)
        const candidate = candidateId ? nodeById.get(candidateId) : null
        if (candidate && (candidate.groupId ?? null) === (node.groupId ?? null)) node.parentWorkspaceId = candidateId
      }
      for (const node of workspaceNodes) {
        if (node.parentWorkspaceId) {
          const parent = nodeById.get(node.parentWorkspaceId)
          if (parent) parent.children.push(node)
        }
      }
      const ungrouped = []
      for (const node of workspaceNodes) {
        if (node.parentWorkspaceId) continue
        if (node.groupId) {
          if (!directWorkspaces.has(node.groupId)) directWorkspaces.set(node.groupId, [])
          directWorkspaces.get(node.groupId).push(node)
        } else {
          ungrouped.push(node)
        }
      }

      const unassigned = []
      for (const sessionId of ids) {
        if (ownerById.has(sessionId)) continue
        const row = rowFor(sessionId)
        if (row) unassigned.push(row)
      }
      sortSessions(unassigned)

      const allSessions = []
      const seenRows = new Set()
      for (const node of workspaceNodes) {
        for (const row of node.sessions) {
          if (!seenRows.has(row.id)) { seenRows.add(row.id); allSessions.push(row) }
        }
      }
      for (const row of unassigned) if (!seenRows.has(row.id)) { seenRows.add(row.id); allSessions.push(row) }
      sortSessions(allSessions)

      const visited = new Set()
      const makeGroup = (group) => {
        if (visited.has(group.id)) return null
        visited.add(group.id)
        const workspaces = directWorkspaces.get(group.id) || []
        const subgroups = (childrenOf.get(group.id) || []).map(makeGroup).filter(Boolean)
        return {
          type: 'group',
          id: group.id,
          key: 'grp:' + group.id,
          title: cleanTitle(group.title) || group.id,
          color: typeof group.color === 'string' && group.color !== '' ? group.color : null,
          collapsed: Boolean(group.collapsed),
          children: [...workspaces, ...subgroups],
        }
      }
      const rootGroups = (childrenOf.get(null) || []).map(makeGroup).filter(Boolean)
      for (const group of groups) {
        if (visited.has(group.id)) continue
        const node = makeGroup(group)
        if (node) rootGroups.push(node)
      }

      return {
        groups: rootGroups,
        ungrouped,
        unassigned,
        totalWorkspaces: nativeWorkspaces.length,
        allSessions,
        filtering: false,
      }
    }

    function filterWorkspaceSidebarModel(model, rawQuery) {
      const q = String(rawQuery || '').trim().toLowerCase()
      if (q === '') return model
      const matches = (...values) => values.some((value) => String(value ?? '').toLowerCase().includes(q))
      const keepSession = (row) => matches(row.label, row.id)
      const keepWorkspace = (workspace) => {
        if (matches(workspace.title, workspace.path)) return workspace
        const sessions = workspace.sessions.filter(keepSession)
        const children = (workspace.children || []).map(keepWorkspace).filter(Boolean)
        return sessions.length > 0 || children.length > 0 ? { ...workspace, sessions, children } : null
      }
      const keepGroup = (group) => {
        if (matches(group.title)) return group
        const children = group.children.map(keepNode).filter(Boolean)
        return children.length > 0 ? { ...group, children } : null
      }
      const keepNode = (node) => node.type === 'group' ? keepGroup(node) : keepWorkspace(node)
      return {
        ...model,
        groups: model.groups.map(keepGroup).filter(Boolean),
        ungrouped: model.ungrouped.map(keepWorkspace).filter(Boolean),
        unassigned: model.unassigned.filter(keepSession),
        allSessions: (model.allSessions || []).filter(keepSession),
        filtering: true,
      }
    }

    function syncOutcomeNotice(value, share) {
      if (value && value.ran === false) {
        if (value.reason === 'busy') return { tone: 'info', text: t('sidebar.syncBusy') }
        if (share && share.syncEnabled === false) return { tone: 'info', text: t('sidebar.syncPaused') }
        return { tone: 'info', text: t('sidebar.syncEngineOff') }
      }
      return { tone: 'ok', text: t('sidebar.synced') }
    }

    function workspaceGroupTarget(workspaceId, share) {
      return share
        ? { kind: 'share', key: share.shareId }
        : { kind: 'workspace', key: workspaceId }
    }

    function isWorkspaceExpanded(preferences, workspaceId, holdsCurrent) {
      const map = preferences && typeof preferences === 'object' ? preferences : {}
      if (Object.prototype.hasOwnProperty.call(map, workspaceId) && typeof map[workspaceId] === 'boolean') return map[workspaceId]
      return holdsCurrent === true
    }

    function recencyTier(updatedAt, now = Date.now(), { tiers = 10 } = {}) {
      const safe = Math.max(1, Number(tiers) || 10)
      const time = Number(updatedAt)
      if (!Number.isFinite(time) || time <= 0) return safe - 1
      const age = Math.max(0, Number(now) - time)
      const step = (7 * 24 * 60 * 60 * 1000) / safe
      return Math.min(safe - 1, Math.floor(age / step))
    }

    function rankRecencyTiers(entries, { tiers = 10 } = {}) {
      const safe = Math.max(1, Number(tiers) || 10)
      const list = (Array.isArray(entries) ? entries : []).filter((entry) => entry && entry.key)
      const result = new Map()
      if (list.length === 0) return result
      const sorted = [...list].sort((a, b) => (Number(b.latest) || 0) - (Number(a.latest) || 0) || String(a.key).localeCompare(String(b.key)))
      const total = sorted.length
      sorted.forEach((entry, index) => {
        const latest = Number(entry.latest) || 0
        const tier = latest <= 0 ? safe - 1 : total <= 1 ? 0 : Math.min(safe - 1, Math.max(0, Math.round((index / (total - 1)) * (safe - 1))))
        result.set(entry.key, tier)
      })
      return result
    }

    function currentSessionWorkspaceId(nativeWorkspaces, sessionsState) {
      const byId = sessionsState && sessionsState.byId ? sessionsState.byId : {}
      const current = Object.values(byId).find((summary) => summary && summary.retainedBy && Number(summary.retainedBy.mainView) > 0)
      if (!current) return null
      for (const workspace of (Array.isArray(nativeWorkspaces) ? nativeWorkspaces : [])) {
        if (workspace && Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(current.id)) return workspace.workspaceId
      }
      return null
    }

    function flattenLogicalGroups(rawGroups, { excludeSubtreeOf = null } = {}) {
      const groups = (Array.isArray(rawGroups) ? rawGroups : [])
        .filter((group) => group && typeof group.id === 'string' && group.id !== '' && !group.deleted)
      const ids = new Set(groups.map((group) => group.id))
      const byId = new Map(groups.map((group) => [group.id, group]))
      const excluded = new Set()
      if (excludeSubtreeOf) {
        excluded.add(excludeSubtreeOf)
        let grew = true
        while (grew) {
          grew = false
          for (const group of groups) {
            if (!excluded.has(group.id) && group.parentId && excluded.has(group.parentId)) {
              excluded.add(group.id)
              grew = true
            }
          }
        }
      }
      const visible = groups.filter((group) => !excluded.has(group.id))
      const visibleIds = new Set(visible.map((group) => group.id))
      const children = new Map()
      for (const group of visible) {
        let parent = group.parentId && group.parentId !== group.id && visibleIds.has(group.parentId) ? group.parentId : null
        // A cycle is broken by promoting its smallest id to a root, matching the Host projection.
        const seen = new Set()
        let cursor = group.id
        while (cursor && visibleIds.has(cursor) && !seen.has(cursor)) {
          seen.add(cursor)
          cursor = byId.get(cursor)?.parentId || null
        }
        if (cursor && visibleIds.has(cursor) && [...seen].sort()[0] === group.id) parent = null
        if (!children.has(parent)) children.set(parent, [])
        children.get(parent).push(group)
      }
      for (const list of children.values()) {
        list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.title || '').localeCompare(String(b.title || '')) || String(a.id).localeCompare(String(b.id)))
      }
      const out = []
      const visited = new Set()
      const walk = (parent, depth) => {
        for (const group of children.get(parent) || []) {
          if (visited.has(group.id)) continue
          visited.add(group.id)
          out.push({ id: group.id, title: cleanTitle(group.title) || group.id, color: typeof group.color === 'string' ? group.color : null, depth, parentId: parent })
          walk(group.id, depth + 1)
        }
      }
      walk(null, 0)
      for (const group of visible) {
        if (visited.has(group.id)) continue
        visited.add(group.id)
        out.push({ id: group.id, title: cleanTitle(group.title) || group.id, color: typeof group.color === 'string' ? group.color : null, depth: 0, parentId: null })
        walk(group.id, 1)
      }
      return out
    }

    function flattenWorkspaceNodes(groups) {
      const out = []
      const walk = (list) => {
        for (const node of list || []) {
          if (node.type === 'workspace') out.push(node)
          else if (node.type === 'group' && Array.isArray(node.children)) walk(node.children)
          if (node.type === 'workspace' && Array.isArray(node.children)) walk(node.children)
        }
      }
      walk(groups)
      return out
    }

    function sessionMenuModel(state = {}) {
      const items = []
      if (!state.archived) items.push({ id: 'pin', labelKey: state.pinned ? 'sessionMenu.unpin' : 'sessionMenu.pin', icon: 'pin' })
      items.push({ id: 'rename', labelKey: 'sessionMenu.rename', icon: 'edit' })
      if (!state.archived && state.readAvailable) {
        items.push({ id: 'read', labelKey: state.unread ? 'sessionMenu.markRead' : 'sessionMenu.markUnread', icon: state.unread ? 'mailOpen' : 'mail', disabled: !state.readReady })
      }
      if (!state.archived) items.push({ id: 'fork', labelKey: 'sessionMenu.fork', icon: 'branch', disabled: !state.forkAvailable })
      items.push({ id: 'copyId', labelKey: 'sessionMenu.copyId', icon: 'copy', separatorBefore: true })
      items.push({ id: 'openFolder', labelKey: 'sessionMenu.openFolder', icon: 'folder', disabled: !state.folderAvailable })
      items.push({
        id: 'registerShare', labelKey: state.alreadyShared ? 'sessionMenu.shared' : 'sidebar.registerShare', icon: 'sync',
        disabled: Boolean(state.alreadyShared) || !state.shareAvailable,
        metaKey: !state.shareAvailable ? 'sessionMenu.noWorkspace' : null,
      })
      items.push({ id: 'archive', labelKey: state.archived ? 'sessionMenu.unarchive' : 'sessionMenu.archive', icon: 'archive', danger: false, separatorBefore: true })
      return items
    }

    function normalizeSidebarView(view) {
      const source = view && typeof view === 'object' ? view : {}
      return {
        kyokiEnabled: typeof source.kyokiEnabled === 'boolean' ? source.kyokiEnabled : true,
        groupBy: ['workspace', 'workspace-tree', 'flat'].includes(source.groupBy) ? source.groupBy : 'workspace',
        orderBy: source.orderBy === 'manual' ? 'manual' : 'updated',
        archivedFilter: ['default', 'show', 'only'].includes(source.archivedFilter) ? source.archivedFilter : 'default',
        overflowThreshold: normalizeOverflowThreshold(source.overflowThreshold),
      }
    }

    function buildSidebarViewModel(input = {}) {
      const view = normalizeSidebarView(input.sidebarView)
      const common = {
        ...input,
        orderBy: view.orderBy,
        archivedFilter: view.archivedFilter,
        showArchived: view.archivedFilter !== 'default',
      }
      if (view.kyokiEnabled) {
        return {
          view,
          mode: 'kyoki',
          model: buildWorkspaceSidebarModel({ ...common, nestWorkspaces: true }),
        }
      }
      const model = buildWorkspaceSidebarModel({
        ...common, groups: [], workspaceGroups: {}, blankLabel: input.blankLabel,
        nestWorkspaces: view.groupBy === 'workspace-tree',
      })
      return {
        view,
        mode: view.groupBy,
        model,
        flatRows: view.groupBy === 'flat' ? model.allSessions || [] : null,
      }
    }

    // Pure drop resolution shared by the pointer drag handler and tests.
    function resolveDragDrop(source, target, ctx = {}) {
      if (!source || !target || !source.id || !target.kind) return null
      const groups = Array.isArray(ctx.groups) ? ctx.groups.filter((group) => group && !group.deleted) : []
      const byId = new Map(groups.map((group) => [group.id, group]))
      const workspaceGroups = ctx.workspaceGroups || {}
      const groupOfWorkspace = (workspaceId) => {
        const candidate = workspaceGroups[workspaceId]
        return typeof candidate === 'string' && byId.has(candidate) ? candidate : null
      }
      if (source.kind === 'workspace') {
        const current = groupOfWorkspace(source.id)
        if (target.kind === 'group') {
          if (!byId.has(target.id)) return null
          return current === target.id ? null : { type: 'assign', workspaceId: source.id, groupId: target.id }
        }
        if (target.kind === 'workspace') {
          if (!target.id || target.id === source.id) return null
          if (!(ctx.workspaceIds instanceof Set) || !ctx.workspaceIds.has(target.id)) return null
          const groupId = groupOfWorkspace(target.id)
          return current === groupId ? null : { type: 'assign', workspaceId: source.id, groupId }
        }
        if (target.kind === 'root') return current === null ? null : { type: 'assign', workspaceId: source.id, groupId: null }
        return null
      }
      if (source.kind === 'group') {
        const group = byId.get(source.id)
        if (!group || target.kind === 'before' || target.kind === 'after') {
          // Also accept target.kind group plus target.pos from callers.
        }
        if (!group) return null
        const isDescendant = (candidateId) => {
          const seen = new Set()
          let cursor = candidateId
          while (cursor && !seen.has(cursor)) {
            if (cursor === source.id) return true
            seen.add(cursor)
            cursor = byId.get(cursor)?.parentId || null
          }
          return false
        }
        if (target.kind === 'root') {
          if ((group.parentId || null) === null) return null
          return { type: 'moveGroup', groupId: source.id, parentId: null, beforeId: null }
        }
        if (target.kind !== 'group' || target.id === source.id || !byId.has(target.id) || isDescendant(target.id)) return null
        const targetGroup = byId.get(target.id)
        const ratio = Number.isFinite(target.ratio) ? Math.max(0, Math.min(1, target.ratio)) : 0.5
        const parentId = targetGroup.parentId || null
        if (ratio >= 0.25 && ratio <= 0.75) {
          if ((group.parentId || null) === targetGroup.id) return null
          return { type: 'moveGroup', groupId: source.id, parentId: targetGroup.id, beforeId: null }
        }
        const siblings = groups.filter((entry) => (entry.parentId || null) === parentId && entry.id !== source.id)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.title || '').localeCompare(String(b.title || '')) || String(a.id).localeCompare(String(b.id)))
        const targetIndex = siblings.findIndex((entry) => entry.id === target.id)
        if (targetIndex < 0) return null
        const beforeId = ratio < 0.25 ? target.id : (siblings[targetIndex + 1]?.id ?? null)
        if ((group.parentId || null) === parentId) {
          const currentSiblings = groups.filter((entry) => (entry.parentId || null) === parentId)
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.title || '').localeCompare(String(b.title || '')) || String(a.id).localeCompare(String(b.id)))
          const currentIndex = currentSiblings.findIndex((entry) => entry.id === source.id)
          const targetPos = currentSiblings.findIndex((entry) => entry.id === (ratio < 0.25 ? target.id : siblings[targetIndex + 1]?.id ?? '__end__'))
          const desired = ratio < 0.25 ? targetIndex : targetIndex + 1
          if (currentIndex === desired || (beforeId === null && currentIndex === currentSiblings.length - 1)) return null
          // Verify desired position against the original list as well.
          const without = currentSiblings.filter((entry) => entry.id !== source.id).map((entry) => entry.id)
          const desiredIndex = beforeId === null ? without.length : without.indexOf(beforeId)
          if (desiredIndex === currentIndex) return null
        }
        return { type: 'moveGroup', groupId: source.id, parentId, beforeId }
      }
      return null
    }

    // ------------------------------------------------------------- relay store
    // One polling/refresh loop shared by RelayPanel and the native sidebar
    // occupant. A response older than the newest applied request is discarded.
    function createRelayTreeStore(fetchTree) {
      let state = { loading: true, tree: null, error: null }
      const listeners = new Set()
      let seq = 0
      let latestApplied = 0
      let consumers = 0
      let timer = null
      let attached = false
      let onFocus = null
      let onVisibility = null

      function getSnapshot() { return state }
      function emit(patch) {
        state = { ...state, ...patch }
        for (const listener of [...listeners]) {
          try { listener(state) } catch { /* one view must not break the other */ }
        }
      }
      function subscribe(listener) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      }
      async function refresh() {
        const ticket = ++seq
        if (!state.tree) emit({ loading: true })
        try {
          const value = await (typeof fetchTree === 'function' ? fetchTree() : remote('tree'))
          if (value && value.ok === false) throw new Error(value.error || 'tree failed')
          if (!value || typeof value !== 'object') throw new Error('tree failed')
          if (ticket < latestApplied) return value
          latestApplied = ticket
          emit({ loading: false, tree: value, error: null })
          return value
        } catch (error) {
          if (ticket < latestApplied) return null
          if (ticket === seq) emit({ loading: false, error: describeError(error) })
          return null
        }
      }
      function schedule() {
        if (timer !== null || consumers <= 0) return
        timer = setTimeout(async () => {
          timer = null
          try {
            const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
            if (consumers > 0 && !hidden) await refresh()
          } finally {
            schedule()
          }
        }, POLL_MS)
        if (timer && typeof timer.unref === 'function') timer.unref()
      }
      function detach() {
        if (!attached) return
        attached = false
        if (typeof window !== 'undefined' && onFocus) window.removeEventListener('focus', onFocus)
        if (typeof document !== 'undefined' && onVisibility) document.removeEventListener('visibilitychange', onVisibility)
        onFocus = null
        onVisibility = null
      }
      function start() {
        consumers += 1
        if (!attached && typeof window !== 'undefined') {
          attached = true
          onFocus = () => { refresh() }
          window.addEventListener('focus', onFocus)
          if (typeof document !== 'undefined') {
            onVisibility = () => { if (document.visibilityState === 'visible') refresh() }
            document.addEventListener('visibilitychange', onVisibility)
          }
        }
        schedule()
      }
      function stop() {
        consumers = Math.max(0, consumers - 1)
        if (consumers === 0) {
          if (timer !== null) { clearTimeout(timer); timer = null }
          detach()
        }
      }
      function clearError() { if (state.error) emit({ error: null }) }
      return { getSnapshot, subscribe, refresh, start, stop, clearError }
    }

    function SidebarIcon(props) {
      const size = (props && props.size) || 20
      return h('svg', { viewBox: '0 0 36 36', width: size, height: size, 'aria-hidden': true, style: { display: 'block' } },
        h('rect', { x: 4.5, y: 7.5, width: 15, height: 10.5, rx: 1.8, fill: '#3b6fe0' }),
        h('rect', { x: 8, y: 19.6, width: 8, height: 1.7, rx: 0.85, fill: '#3b6fe0' }),
        h('rect', { x: 16.5, y: 14.5, width: 15, height: 10.5, rx: 1.8, fill: '#7fa2ff' }),
        h('rect', { x: 20, y: 26.6, width: 8, height: 1.7, rx: 0.85, fill: '#7fa2ff' }),
        h('path', { d: 'M22.6 10.4a5.4 5.4 0 0 1 5 3.4l1.5-1.1-0.4 3.9-3.6-1.4 1.5-1.1a3.6 3.6 0 0 0-3.3-2.1z', fill: '#2ea043' }),
        h('path', { d: 'M13.4 21.6a5.4 5.4 0 0 1-5-3.4l-1.5 1.1 0.4-3.9 3.6 1.4-1.5 1.1a3.6 3.6 0 0 0 3.3 2.1z', fill: '#2ea043' }))
    }

    function Switch({ on, onToggle, label, disabled }) {
      return h('button', {
        type: 'button',
        className: 'kwr-switch' + (on ? ' is-on' : ''),
        role: 'switch',
        'aria-checked': on ? 'true' : 'false',
        'aria-label': label,
        title: label,
        disabled: Boolean(disabled),
        onClick: (event) => { event.stopPropagation(); onToggle(!on) },
      })
    }

    function OverflowThresholdControl({ value, disabled, onCommit }) {
      const current = normalizeOverflowThreshold(value)
      const [draft, setDraft] = useState(String(current))
      const [saving, setSaving] = useState(false)
      const lock = useRef(false)
      useEffect(() => { setDraft(String(current)) }, [current])
      const busy = Boolean(disabled || saving)
      const parsed = parseOverflowThresholdInput(draft)

      const apply = async (next) => {
        if (lock.current || disabled) return
        setDraft(String(next))
        if (next === current) return
        lock.current = true
        setSaving(true)
        try {
          const ok = await onCommit(next)
          setDraft(String(ok ? next : current))
        } catch {
          setDraft(String(current))
        } finally {
          lock.current = false
          setSaving(false)
        }
      }
      const bump = (delta) => apply(normalizeOverflowThreshold(parsed + delta))

      return h('div', { className: 'kwr-threshold-control', role: 'group', 'aria-label': t('detail.overflowThreshold') },
        h('span', { className: 'kwr-muted' }, t('detail.overflowThreshold')),
        h('button', {
          type: 'button', className: 'kwr-btn kwr-threshold-step', title: '−1',
          'aria-label': `${t('detail.overflowThreshold')} − 1`,
          disabled: busy || parsed <= OVERFLOW_THRESHOLD_MIN,
          onClick: () => bump(-1),
        }, '−'),
        h('input', {
          type: 'number', className: 'kwr-input kwr-threshold-input',
          min: OVERFLOW_THRESHOLD_MIN, max: OVERFLOW_THRESHOLD_MAX, step: 1,
          value: draft, disabled: busy, 'aria-label': t('detail.overflowThreshold'),
          onChange: (event) => setDraft(event.target.value),
          onBlur: (event) => {
            const parent = event.currentTarget.parentElement
            if (parent && event.relatedTarget && parent.contains(event.relatedTarget)) return
            apply(parseOverflowThresholdInput(event.target.value))
          },
          onKeyDown: (event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (typeof event.currentTarget.blur === 'function') event.currentTarget.blur()
            else apply(parseOverflowThresholdInput(event.currentTarget.value))
          },
        }),
        h('button', {
          type: 'button', className: 'kwr-btn kwr-threshold-step', title: '+1',
          'aria-label': `${t('detail.overflowThreshold')} + 1`,
          disabled: busy || parsed >= OVERFLOW_THRESHOLD_MAX,
          onClick: () => bump(1),
        }, '+'),
        h('span', { className: 'kwr-muted kwr-threshold-range' }, t('detail.overflowThresholdRange')),
      )
    }

    function Alert({ tone, text, onDismiss }) {
      if (!text) return null
      return h('div', { className: 'kwr-alert kwr-alert--' + (tone || 'error'), role: 'alert', 'aria-live': 'assertive' },
        h('span', { className: 'kwr-alert-text' }, text),
        onDismiss && h('button', { type: 'button', className: 'kwr-btn', onClick: onDismiss }, t('common.dismiss')))
    }

    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null, revision: 0 }
      }

      static getDerivedStateFromError(error) {
        return { error }
      }

      componentDidCatch(error) {
        try { console.error('kyoki-workstation-relay: panel view failed', error) } catch { /* logging is best effort */ }
      }

      render() {
        if (this.state.error) {
          return h('div', { className: 'kwr-banner', role: 'alert' },
            h('strong', null, t('panel.crashed')),
            h('div', { className: 'kwr-muted', style: { wordBreak: 'break-word', margin: '6px 0' } }, String(this.state.error?.message || this.state.error)),
            h('button', {
              type: 'button', className: 'kwr-btn kwr-btn--primary',
              onClick: () => this.setState((current) => ({ error: null, revision: current.revision + 1 })),
            }, t('panel.backOverview')))
        }
        return h(React.Fragment, { key: this.state.revision }, this.props.children)
      }
    }

    function Dot({ tone }) {
      return h('span', { className: 'kwr-dot' + (tone ? ' kwr-dot--' + tone : ''), 'aria-hidden': true })
    }

    function ModeBadge({ mode }) {
      const map = {
        'send-receive': ['⇄', 'mode.send-receive'],
        'send-only': ['↑', 'mode.send-only'],
        'receive-only': ['↓', 'mode.receive-only'],
      }
      const entry = map[mode]
      if (!entry) return null
      return h('span', { className: 'kwr-badge' }, `${entry[0]} ${t(entry[1])}`)
    }

    function RuleBadge({ mode }) {
      const map = {
        include: ['kwr-badge--sync', 'rule.include'],
        exclude: ['kwr-badge--exclude', 'rule.exclude'],
        pause: ['kwr-badge--pause', 'rule.pause'],
      }
      const entry = map[mode] || ['', 'rule.include']
      return h('span', { className: 'kwr-badge ' + entry[0] }, t(entry[1]))
    }

    // --------------------------------------------------------- sidebar pieces
    function SvgIcon({ name, size = 14 }) {
      const paths = {
        chevron: [['path', { d: 'M9 5.5l6.5 6.5L9 18.5' }]],
        plus: [['path', { d: 'M12 5v14M5 12h14' }]],
        more: [
          ['circle', { cx: 5, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }],
          ['circle', { cx: 12, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }],
          ['circle', { cx: 19, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }],
        ],
        search: [['circle', { cx: 11, cy: 11, r: 6.2 }], ['path', { d: 'M16 16l4.2 4.2' }]],
        close: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
        folder: [['path', { d: 'M3.5 7.5a2 2 0 012-2h4l2 2.2h7a2 2 0 012 2v7.8a2 2 0 01-2 2h-13a2 2 0 01-2-2z' }]],
        pin: [['path', { d: 'M9 4h6l-1 5 3 3v2h-4v6h-2v-6H7v-2l3-3z' }]],
        check: [['path', { d: 'M5 12.5l4.2 4.2L19 7' }]],
        back: [['path', { d: 'M14.5 5.5L8 12l6.5 6.5' }]],
        archive: [['path', { d: 'M4 7h16v4H4zM6 11v8h12v-8M10 15h4' }]],
        edit: [['path', { d: 'M4 20l4.2-.8L19 8.4 15.6 5 4.8 15.8zM13.8 6.8l3.4 3.4' }]],
        sync: [['path', { d: 'M19.5 9A8 8 0 006 6.2L4 8.5M4.5 15A8 8 0 0018 17.8l2-2.3M4 4.5v4h4M20 19.5v-4h-4' }]],
        trash: [['path', { d: 'M5 7h14M9 7V4.5h6V7M7 7l.8 12h8.4L17 7M10 10.5v5M14 10.5v5' }]],
        pause: [['path', { d: 'M9 5v14M15 5v14' }]],
        copy: [['rect', { x: 8, y: 8, width: 11, height: 11, rx: 2 }], ['path', { d: 'M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2' }]],
        branch: [['circle', { cx: 6, cy: 5, r: 2 }], ['circle', { cx: 6, cy: 19, r: 2 }], ['circle', { cx: 18, cy: 9, r: 2 }], ['path', { d: 'M6 7v10M6 12c5 0 6-1 10-1' }]],
        mail: [['rect', { x: 3, y: 5.5, width: 18, height: 13, rx: 2 }], ['path', { d: 'M4 7l8 6 8-6' }]],
        mailOpen: [['path', { d: 'M3 10l9-6 9 6v8H3zM4 10l8 5 8-5' }]],
        sliders: [['path', { d: 'M4 7h9M17 7h3M4 17h3M11 17h9' }], ['circle', { cx: 15, cy: 7, r: 2 }], ['circle', { cx: 9, cy: 17, r: 2 }]],
        folderUp: [['path', { d: 'M3.5 7.5a2 2 0 012-2h4l2 2.2h7a2 2 0 012 2v7.8a2 2 0 01-2 2h-13a2 2 0 01-2-2zM12 17v-5M9.5 14.5L12 12l2.5 2.5' }]],
        arrowUp: [['path', { d: 'M12 19V5M6 11l6-6 6 6' }]],
        arrowDown: [['path', { d: 'M12 5v14M6 13l6 6 6-6' }]],
        grip: [['circle', { cx: 9, cy: 6, r: 1.1, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 15, cy: 6, r: 1.1, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 9, cy: 12, r: 1.1, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 15, cy: 12, r: 1.1, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 9, cy: 18, r: 1.1, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 15, cy: 18, r: 1.1, fill: 'currentColor', stroke: 'none' }]],
        eyeOff: [['path', { d: 'M3 3l18 18M10.6 6.2A10.6 10.6 0 0112 6c5 0 8.5 4.2 9.5 6-.4.8-1.4 2.3-2.8 3.6M6.3 8.2C4.5 9.5 3.1 11.2 2.5 12c1 1.8 4.5 6 9.5 6 1.4 0 2.7-.3 3.9-.8M9.9 9.9a3 3 0 004.2 4.2' }]],
      }
      const children = (paths[name] || []).map(([tag, attrs], index) => h(tag, { key: index, ...attrs }))
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
        style: { display: 'block' },
      }, children)
    }

    function useObservable(source) {
      const [snapshot, setSnapshot] = useState(() => (source && typeof source.getSnapshot === 'function' ? source.getSnapshot() : null))
      useEffect(() => {
        if (!source || typeof source.getSnapshot !== 'function') return undefined
        let alive = true
        const update = () => { if (alive) setSnapshot(source.getSnapshot()) }
        update()
        const off = typeof source.subscribe === 'function' ? source.subscribe(update) : null
        return () => {
          alive = false
          if (typeof off === 'function') off()
        }
      }, [source])
      return snapshot
    }

    function useRelayTree(store) {
      const [snapshot, setSnapshot] = useState(() => store.getSnapshot())
      useEffect(() => {
        let alive = true
        const off = store.subscribe((next) => { if (alive) setSnapshot(next) })
        store.start()
        store.refresh()
        return () => {
          alive = false
          off()
          store.stop()
        }
      }, [store])
      return snapshot
    }

    function placePopupMenu({ anchor, width, height, vw, vh, margin = 8, gap = 4 }) {
      const viewportWidth = Math.max(0, Number(vw) || 0)
      const viewportHeight = Math.max(0, Number(vh) || 0)
      const inset = Math.max(0, Number(margin) || 0)
      const spacing = Math.max(0, Number(gap) || 0)
      const panelWidth = Math.min(Math.max(0, Number(width) || 0), Math.max(0, viewportWidth - inset * 2))
      const maxLeft = Math.max(inset, viewportWidth - inset - panelWidth)
      const left = Math.max(inset, Math.min(Number(anchor && anchor.left) || 0, maxLeft))
      const anchorTop = anchor && anchor.top != null && Number.isFinite(Number(anchor.top)) ? Number(anchor.top) : (Number(anchor && anchor.bottom) || 0)
      const anchorBottom = anchor && anchor.bottom != null && Number.isFinite(Number(anchor.bottom)) ? Number(anchor.bottom) : anchorTop
      const naturalHeight = Math.max(0, Number(height) || 0)
      const bottomLimit = Math.max(inset, viewportHeight - inset)
      const belowTop = Math.min(Math.max(inset, anchorBottom + spacing), bottomLimit)
      const belowSpace = Math.max(0, bottomLimit - belowTop)
      const aboveBottom = Math.max(inset, Math.min(anchorTop - spacing, bottomLimit))
      const aboveSpace = Math.max(0, aboveBottom - inset)
      if (naturalHeight > belowSpace && aboveSpace > belowSpace) {
        return { left, top: Math.max(inset, aboveBottom - naturalHeight), width: panelWidth, maxHeight: aboveSpace, placement: 'above' }
      }
      return { left, top: belowTop, width: panelWidth, maxHeight: belowSpace, placement: 'below' }
    }

    function PopupMenu({ anchor, trigger = null, label, width = 224, onClose, children, overlay = null, onEscape = null }) {
      const ref = useRef(null)
      const menuRef = useRef(null)
      const [position, setPosition] = useState(() => ({ left: 8, top: 8, width, maxHeight: 300, placement: 'below' }))
      useEffect(() => {
        const node = menuRef.current
        if (node) {
          const first = node.querySelector('[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)')
          if (first) first.focus()
        }
        const onDown = (event) => {
          if (ref.current && !ref.current.contains(event.target)) onClose()
        }
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          if (typeof onEscape === 'function' && onEscape()) return
          onClose(true)
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDown)
          document.removeEventListener('keydown', onKey)
        }
      }, [onClose])
      useLayoutEffect(() => {
        let frame = null
        const place = () => {
          const node = menuRef.current
          if (!node) return
          const vw = window.visualViewport?.width || window.innerWidth || 1024
          const vh = window.visualViewport?.height || window.innerHeight || 768
          let live = anchor
          if (trigger) {
            if (!trigger.isConnected) { onClose(); return }
            const rect = trigger.getBoundingClientRect()
            if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) { onClose(); return }
            live = { left: Math.max(0, rect.left), right: Math.min(vw, rect.right), top: Math.max(0, rect.top), bottom: Math.min(vh, rect.bottom) }
          }
          const rect = node.getBoundingClientRect()
          const height = Math.max(0, node.scrollHeight || rect.height)
          const next = placePopupMenu({ anchor: live, width, height, vw, vh })
          setPosition((previous) => (
            previous.left === next.left && previous.top === next.top && previous.width === next.width
              && previous.maxHeight === next.maxHeight && previous.placement === next.placement
              ? previous : next
          ))
        }
        const schedule = () => {
          if (frame) return
          frame = requestAnimationFrame(() => { frame = null; place() })
        }
        place()
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
        if (observer && menuRef.current) observer.observe(menuRef.current)
        window.addEventListener('resize', schedule)
        window.addEventListener('scroll', schedule, true)
        window.visualViewport?.addEventListener('resize', schedule)
        window.visualViewport?.addEventListener('scroll', schedule)
        return () => {
          if (frame) cancelAnimationFrame(frame)
          observer?.disconnect()
          window.removeEventListener('resize', schedule)
          window.removeEventListener('scroll', schedule, true)
          window.visualViewport?.removeEventListener('resize', schedule)
          window.visualViewport?.removeEventListener('scroll', schedule)
        }
      }, [anchor.left, anchor.right, anchor.top, anchor.bottom, width, trigger, onClose])
      const onKeyDown = (event) => {
        const node = menuRef.current
        if (!node) return
        const items = [...node.querySelectorAll('[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)')]
        if (items.length === 0) return
        const index = items.indexOf(document.activeElement)
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          items[(index + 1 + items.length) % items.length].focus()
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          items[(index - 1 + items.length) % items.length].focus()
        } else if (event.key === 'Home') {
          event.preventDefault(); items[0].focus()
        } else if (event.key === 'End') {
          event.preventDefault(); items[items.length - 1].focus()
        }
      }
      const menu = h('div', {
        key: 'menu', ref: menuRef, className: 'kwr-sb-menu', role: 'menu', 'aria-label': label, onKeyDown,
        'data-kwr-popup': 'true',
        onBlur: (event) => {
          if (event.relatedTarget && !(ref.current && ref.current.contains(event.relatedTarget))) onClose()
        },
        style: { width: `${position.width}px`, maxHeight: `${position.maxHeight}px` },
      }, children)
      const parts = [menu]
      if (overlay) parts.push(overlay)
      return h('div', {
        ref, className: 'kwr-sb-layer', 'data-kwr-layer': 'true',
        'data-kwr-popup-placement': position.placement,
        onBlur: (event) => {
          if (event.relatedTarget && !(event.currentTarget.contains(event.relatedTarget))) onClose()
        },
        style: { left: `${position.left}px`, top: `${position.top}px` },
      }, parts)
    }

    function MenuItem({ icon, label, meta, metaTitle, disabled, danger, checked, role, onClick, onMouseDown, onKeyDown, onMouseEnter }) {
      const content = []
      if (checked !== undefined) content.push(h('span', { key: 'check', className: 'kwr-sb-mi-check', 'aria-hidden': true }, checked ? h(SvgIcon, { name: 'check', size: 13 }) : ''))
      else if (icon) content.push(h('span', { key: 'icon', className: 'kwr-sb-mi-icon', 'aria-hidden': true }, typeof icon === 'string' ? h(SvgIcon, { name: icon, size: 14 }) : icon))
      content.push(h('span', { key: 'label', className: 'kwr-sb-mi-label' }, label))
      if (meta) content.push(h('span', { key: 'meta', className: 'kwr-sb-mi-meta', title: metaTitle || meta }, meta))
      return h('button', {
        type: 'button', role: role || 'menuitem', className: 'kwr-sb-mi', disabled: Boolean(disabled),
        'data-danger': danger ? 'true' : undefined, 'aria-checked': role && checked !== undefined ? String(checked) : undefined,
        title: metaTitle || undefined, onClick, onMouseDown, onKeyDown, onMouseEnter,
      }, content)
    }

    function FlyoutPanel({ anchor, label, width = 228, level = 0, children, onMouseEnter, onMouseLeave, onKeyDown }) {
      const ref = useRef(null)
      const [position, setPosition] = useState({ left: 8, top: 8, maxHeight: 300, width })
      useLayoutEffect(() => {
        let frame = null
        const place = () => {
          const node = ref.current
          if (!node) return
          const vw = window.visualViewport?.width || window.innerWidth || 1024
          const vh = window.visualViewport?.height || window.innerHeight || 768
          const margin = 8
          const panelWidth = Math.min(width, Math.max(180, vw - margin * 2))
          const rect = node.getBoundingClientRect()
          const height = Math.min(node.scrollHeight || rect.height, vh - margin * 2)
          let left = anchor.right + 4
          if (left + panelWidth > vw - margin) left = anchor.left - panelWidth - 4
          if (left < margin) left = Math.max(margin, Math.min(vw - margin - panelWidth, anchor.left))
          let top = anchor.top
          const below = vh - anchor.top - margin
          if (height > below) top = anchor.bottom - height
          top = Math.max(margin, Math.min(top, vh - margin - height))
          setPosition((prev) => (prev.left === left && prev.top === top && prev.width === panelWidth && prev.maxHeight === vh - margin * 2 ? prev : { left, top, width: panelWidth, maxHeight: vh - margin * 2 }))
        }
        const schedule = () => {
          if (frame) return
          frame = requestAnimationFrame(() => { frame = null; place() })
        }
        place()
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
        if (observer && ref.current) observer.observe(ref.current)
        window.addEventListener('resize', schedule)
        window.addEventListener('scroll', schedule, true)
        window.visualViewport?.addEventListener('resize', schedule)
        window.visualViewport?.addEventListener('scroll', schedule)
        return () => {
          if (frame) cancelAnimationFrame(frame)
          observer?.disconnect()
          window.removeEventListener('resize', schedule)
          window.removeEventListener('scroll', schedule, true)
          window.visualViewport?.removeEventListener('resize', schedule)
          window.visualViewport?.removeEventListener('scroll', schedule)
        }
      }, [anchor.left, anchor.top, anchor.right, anchor.bottom, width])
      return h('div', {
        ref, className: 'kwr-sb-flyout', role: 'menu', 'aria-label': label, tabIndex: -1, 'data-kwr-flyout-level': level,
        onMouseEnter, onMouseLeave, onKeyDown,
        style: { left: `${position.left}px`, top: `${position.top}px`, width: `${position.width}px`, maxHeight: `${position.maxHeight}px` },
      }, children)
    }

    function ModalDialog({ title, children, onClose }) {
      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [onClose])
      return h('div', {
        className: 'kwr-sb-modal-backdrop', role: 'presentation',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
      }, h('div', { className: 'kwr-sb-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, children))
    }

    function InlineInput({ placeholder, label, initial = '', busy, onSubmit, onCancel }) {
      const [value, setValue] = useState(initial)
      const ref = useRef(null)
      useEffect(() => {
        if (ref.current) {
          try { ref.current.focus(); ref.current.select() } catch { /* focus is best effort */ }
        }
      }, [])
      const submit = () => {
        const text = cleanTitle(value)
        if (text !== '' && !busy) onSubmit(text)
      }
      return h('div', { className: 'kwr-sb-inline' }, [
        h('input', {
          key: 'input', ref, value, placeholder, 'aria-label': label, disabled: busy,
          onChange: (event) => setValue(event.target.value),
          onKeyDown: (event) => {
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing) { event.preventDefault(); event.stopPropagation(); submit() }
            else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel() }
          },
        }),
        h('button', { key: 'ok', type: 'button', className: 'kwr-sb-link', disabled: busy || cleanTitle(value) === '', onClick: submit }, t('dialog.confirm')),
        h('button', { key: 'cancel', type: 'button', className: 'kwr-sb-link', disabled: busy, onClick: onCancel }, t('common.cancel')),
      ])
    }

    function TextPromptDialog({ title, inputLabel, initial = '', busy, confirmLabel, onSubmit, onClose }) {
      const [value, setValue] = useState(initial)
      const ref = useRef(null)
      useEffect(() => {
        if (ref.current) {
          try { ref.current.focus(); ref.current.select() } catch { /* focus is best effort */ }
        }
      }, [])
      const text = cleanTitle(value)
      const submit = () => { if (text !== '' && !busy) onSubmit(text) }
      return h(ModalDialog, { title, onClose }, [
        h('h4', { key: 'title' }, title),
        h('input', {
          key: 'input', ref, className: 'kwr-sb-modal-input', value, 'aria-label': inputLabel, disabled: busy,
          onChange: (event) => setValue(event.target.value),
          onKeyDown: (event) => {
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing) { event.preventDefault(); submit() }
          },
        }),
        h('div', { key: 'actions', className: 'kwr-sb-modal-actions' }, [
          h('button', { key: 'cancel', type: 'button', className: 'kwr-btn', disabled: busy, onClick: onClose }, t('common.cancel')),
          h('button', { key: 'ok', type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy || text === '', onClick: submit }, confirmLabel || t('dialog.confirm')),
        ]),
      ])
    }

    class SidebarBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }
      static getDerivedStateFromError() { return { failed: true } }
      componentDidCatch(error) {
        try { console.error('kyoki-workstation-relay: grouped sidebar failed', error) } catch { /* logging is best effort */ }
        if (typeof this.props.onError === 'function') {
          Promise.resolve().then(() => this.props.onError(error))
        }
      }
      render() {
        if (!this.state.failed) return this.props.children
        return h('div', { className: 'kwr-sb-state kwr-sb-state--error', role: 'alert' },
          t('sidebar.crashed'),
          h('button', { type: 'button', className: 'kwr-sb-link', onClick: () => this.props.onError() }, t('sidebar.useNative')))
      }
    }

    function WorkspaceSidebarSlot(props) {
      return typeof props.useSectionScroller === 'function'
        ? h(WorkspaceSidebarWithScroller, props)
        : h(WorkspaceSidebar, { ...props, bindScrollerRef: null })
    }

    function WorkspaceSidebarWithScroller(props) {
      const handoff = props.useSectionScroller()
      return h(WorkspaceSidebar, { ...props, bindScrollerRef: handoff && handoff.bindScrollerRef })
    }

    function WorkspaceSidebar(props) {
      const { relayStore, sessionsService, workspacesService, uiWorkspaceService, desktopFilesService, sessionStatusService, onUseNative } = props
      const relay = useRelayTree(relayStore)
      const sessionSnap = useObservable(sessionsService && sessionsService.list)
      const workspaceSnap = useObservable(workspacesService && workspacesService.list)
      const sessionStatusMap = useObservable(sessionStatusService)
      const sessionStatusReady = useObservable(sessionStatusService && sessionStatusService.readingReady)
      const [localPrefs, setLocalPrefs] = useLocalPrefs()
      const [expandedOverride, setExpandedOverride] = useState(() => ({ ...readLocalPrefs().groupExpanded }))
      const [collapsedWorkspaces, setCollapsedWorkspaces] = useState(readCollapsedSet)
      const [overflowExpanded, setOverflowExpanded] = useState(readOverflowExpandedSet)
      const [workspaceOverride, setWorkspaceOverride] = useState(() => ({ ...readLocalPrefs().workspaceExpanded }))
      const [activityNow, setActivityNow] = useState(Date.now())
      useEffect(() => { const timer = setInterval(() => setActivityNow(Date.now()), 60000); return () => clearInterval(timer) }, [])
      const [dialog, setDialog] = useState(null)
      const [inlineGroup, setInlineGroup] = useState(null)
      const [searchOpen, setSearchOpen] = useState(false)
      const [query, setQuery] = useState('')
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const [menu, setMenu] = useState(null)
      const [drag, setDrag] = useState(null)
      const menuRef = useRef(null)
      const rootRef = useRef(null)
      const dragRef = useRef(null)
      const dragSuppressClickRef = useRef(false)
      const triggerRefs = useRef(new Map())
      const searchRef = useRef(null)
      const pickerOpenRef = useRef(null)
      const pickerCloseRef = useRef(null)
      const dragSource = drag && drag.active ? { kind: drag.kind, id: drag.id } : null

      useEffect(() => {
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsedWorkspaces]))
        } catch { /* browser-local expansion is a convenience */ }
      }, [collapsedWorkspaces])
      useEffect(() => {
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem(OVERFLOW_EXPANDED_KEY, JSON.stringify([...overflowExpanded]))
        } catch { /* browser-local expansion is a convenience */ }
      }, [overflowExpanded])
      useEffect(() => {
        if (searchOpen && searchRef.current) {
          try { searchRef.current.focus() } catch { /* focus is best effort */ }
        }
      }, [searchOpen])
      useEffect(() => {
        if (!notice) return undefined
        const timer = setTimeout(() => setNotice((current) => (current === notice ? null : current)), notice.tone === 'error' ? 8000 : 4200)
        return () => clearTimeout(timer)
      }, [notice])

      const setMenuState = (next) => { menuRef.current = next; setMenu(next) }
      const closeMenu = useCallback((restore) => {
        if (pickerOpenRef.current) { clearTimeout(pickerOpenRef.current); pickerOpenRef.current = null }
        if (pickerCloseRef.current) { clearTimeout(pickerCloseRef.current); pickerCloseRef.current = null }
        const current = menuRef.current
        menuRef.current = null
        setMenu(null)
        if (restore === true && current && current.triggerKey) {
          const target = triggerRefs.current.get(current.triggerKey)
          if (target && typeof target.focus === 'function') {
            const focus = () => { try { target.focus() } catch { /* trigger may have unmounted */ } }
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus)
            else setTimeout(focus, 0)
          }
        }
      }, [])

      const tree = relay.tree
      const groups = Array.isArray(tree && tree.groups) ? tree.groups : []
      const shares = Array.isArray(tree && tree.shares) ? tree.shares : []
      const workspaceGroups = useMemo(() => {
        const map = {}
        for (const workspace of (tree && Array.isArray(tree.workspaces) ? tree.workspaces : [])) {
          if (workspace && typeof workspace.id === 'string' && typeof workspace.group === 'string' && workspace.group !== '') {
            map[workspace.id] = workspace.group
          }
        }
        return map
      }, [tree])
      const shareByWorkspace = useMemo(() => {
        const map = new Map()
        for (const share of shares) if (share && share.workspaceId) map.set(share.workspaceId, share)
        return map
      }, [shares])
      const orderedGroups = useMemo(() => flattenLogicalGroups(groups), [groups])

      const nativeWorkspaces = workspaceSnap && Array.isArray(workspaceSnap.items) ? workspaceSnap.items : []
      const nativeWorkspaceById = new Map(nativeWorkspaces.map((workspace) => [workspace.workspaceId, workspace]))
      const blankLabel = t('sidebar.newSession')
      const sidebarView = normalizeSidebarView({ ...(tree && tree.sidebarView ? tree.sidebarView : {}), ...localPrefs.sidebarView })
      const hiddenGroups = new Set(localPrefs.hiddenGroups || [])
      const isGroupEffectivelyHidden = (groupId, groupMap) => {
        let cursor = groupId
        const seen = new Set()
        while (cursor && !seen.has(cursor)) {
          if (hiddenGroups.has(cursor)) return true
          seen.add(cursor)
          cursor = groupMap.get(cursor)?.parentId || null
        }
        return false
      }
      const allGroupById = new Map(groups.map((group) => [group.id, group]))
      const visibleGroupsForModel = groups.filter((group) => !isGroupEffectivelyHidden(group.id, allGroupById))
      const visibleNativeWorkspaces = nativeWorkspaces.filter((workspace) => {
        const gid = workspaceGroups[workspace.workspaceId]
        return !gid || !isGroupEffectivelyHidden(gid, allGroupById)
      })
      const built = useMemo(() => buildSidebarViewModel({
        groups: visibleGroupsForModel,
        workspaceGroups,
        nativeWorkspaces: visibleNativeWorkspaces,
        sessionsState: sessionSnap || { ids: [], byId: {} },
        archivedSessionIds: workspaceSnap ? workspaceSnap.archivedSessionIds : [],
        pinnedSessionIds: workspaceSnap ? workspaceSnap.pinnedSessionIds : [],
        sidebarView,
        blankLabel,
      }), [visibleGroupsForModel, workspaceGroups, visibleNativeWorkspaces, sessionSnap, workspaceSnap, sidebarView.kyokiEnabled, sidebarView.groupBy, sidebarView.orderBy, sidebarView.archivedFilter, blankLabel, localPrefs.hiddenGroups])
      const model = built.model
      const filtered = useMemo(() => filterWorkspaceSidebarModel(model, query), [model, query])
      const searching = query.trim() !== ''
      const currentWorkspaceId = currentSessionWorkspaceId(nativeWorkspaces, sessionSnap)
      const workspacePreferences = {
        ...(tree && tree.workspaceExpanded && typeof tree.workspaceExpanded === 'object' ? tree.workspaceExpanded : {}),
        ...workspaceOverride,
      }
      const workspaceExpanded = (workspaceId) => isWorkspaceExpanded(workspacePreferences, workspaceId, currentWorkspaceId === workspaceId)
      const groupById = new Map(groups.map((group) => [group.id, group]))
      const activityFor = (node) => {
        let latest = 0
        let running = false
        let completed = false
        const visit = (entry) => {
          if (!entry) return
          if (Array.isArray(entry.sessions)) {
            for (const row of entry.sessions) {
              const summary = sessionSnap && sessionSnap.byId ? sessionSnap.byId[row.id] : null
              const time = Number(summary && summary.updatedAt) || 0
              if (time > latest) latest = time
              if (row.running || (summary && summary.running)) running = true
              const status = sessionStatusMap && typeof sessionStatusMap.get === 'function' ? sessionStatusMap.get(row.id) : null
              if (status && status.completionUnread === true) completed = true
            }
          }
          if (Array.isArray(entry.children)) for (const child of entry.children) visit(child)
        }
        visit(node)
        return { tier: recencyTier(latest, activityNow, { tiers: 16 }), latest, running, completed, activity: running ? 'running' : completed ? 'completed' : 'idle' }
      }
      const recencyTitle = (activity) => {
        const words = []
        if (activity.activity === 'running') words.push(t('activity.running'))
        else if (activity.activity === 'completed') words.push(t('activity.completed'))
        if (activity.latest) {
          const age = Math.max(0, activityNow - activity.latest)
          const mins = Math.floor(age / 60000)
          if (mins < 60) words.push(t('activity.minutes', { count: mins }))
          else if (mins < 1440) words.push(t('activity.hours', { count: Math.floor(mins / 60) }))
          else words.push(t('activity.days', { count: Math.floor(mins / 1440) }))
        } else words.push(t('activity.none'))
        return words.join(' · ')
      }
      const groupAncestors = (groupId) => {
        const ids = []
        const seen = new Set()
        let cursor = groupId
        while (cursor && !seen.has(cursor)) {
          const group = groupById.get(cursor)
          if (!group || group.deleted) break
          ids.push(cursor)
          seen.add(cursor)
          cursor = group.parentId || null
        }
        return ids
      }

      const showOk = (text) => setNotice({ tone: 'ok', text })
      const showInfo = (text) => setNotice({ tone: 'info', text })
      const showError = (error) => setNotice({ tone: 'error', text: describeError(error) })
      const copyWorkspacePath = (node) => {
        const value = typeof node?.path === 'string' ? node.path : ''
        if (!value) { showInfo(t('path.none')); return }
        try {
          Promise.resolve(navigator.clipboard.writeText(value)).then(() => showOk(t('path.copied'))).catch(() => showError(new Error(t('path.copyFailed'))))
        } catch { showError(new Error(t('path.copyFailed'))) }
      }

      const runAction = useCallback(async (key, action, successText, errorTextFor) => {
        setBusy(key)
        setNotice(null)
        try {
          const value = await action()
          if (value && value.ok === false) throw new Error(value.error || t('error.generic'))
          if (successText) setNotice({ tone: 'ok', text: typeof successText === 'function' ? successText(value) : successText })
          await relayStore.refresh()
          return value === undefined ? true : value
        } catch (error) {
          const directed = typeof errorTextFor === 'function' ? errorTextFor(error) : null
          setNotice({ tone: 'error', text: directed || describeError(error) })
          return null
        } finally {
          setBusy(null)
        }
      }, [relayStore])
      const updateSidebarView = (patch) => {
        setLocalPrefs({ sidebarView: { ...localPrefs.sidebarView, ...patch } })
        remote('saveSidebarPreferences', { options: { sidebarView: patch } }).catch(() => {})
      }

      const toggleGroup = async (group, open) => {
        if (searching) return
        const collapsed = open
        const nextOpen = !collapsed
        const nextOverrides = { ...expandedOverride, [group.id]: nextOpen }
        setExpandedOverride(nextOverrides)
        setLocalPrefs({ groupExpanded: nextOverrides })
        setBusy('group:' + group.id)
        try {
          const value = await remote('saveGroup', { options: { groupId: group.id, patch: { collapsed } } })
          if (value && value.ok === false) throw new Error(value.error || t('error.generic'))
          await relayStore.refresh()
        } catch (error) {
          showInfo(t('pref.localOnly'))
        } finally {
          setBusy(null)
        }
      }
      const toggleCollapsed = (key) => {
        setCollapsedWorkspaces((current) => {
          const next = new Set(current)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }
      const toggleOverflow = (key) => {
        setOverflowExpanded((current) => {
          const next = new Set(current)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }
      const isGroupOpen = (group) => {
        if (searching) return true
        return Object.prototype.hasOwnProperty.call(expandedOverride, group.id) ? Boolean(expandedOverride[group.id]) : !group.collapsed
      }
      const isBucketOpen = (key) => {
        if (typeof key === 'string' && key.startsWith('bucket:overflow:')) return searching || overflowExpanded.has(key)
        return searching || !collapsedWorkspaces.has(key)
      }
      const revealGroupChain = async (groupId) => {
        if (!groupId) return
        const ids = groupAncestors(groupId).filter((id) => {
          const group = groupById.get(id)
          return group && (group.collapsed || expandedOverride[id] === false)
        })
        if (ids.length === 0) return
        const nextOverrides = { ...expandedOverride }
        for (const id of ids) nextOverrides[id] = true
        setExpandedOverride(nextOverrides)
        setLocalPrefs({ groupExpanded: nextOverrides })
        try {
          for (const id of ids) {
            const value = await remote('saveGroup', { options: { groupId: id, patch: { collapsed: false } } })
            if (value && value.ok === false) throw new Error(value.error || t('error.generic'))
          }
          await relayStore.refresh()
        } catch { /* local expansion stays effective */ }
      }
      const persistWorkspaceReveal = async (workspaceId, groupId) => {
        const nextOverrides = { ...workspaceOverride, [workspaceId]: true }
        setWorkspaceOverride(nextOverrides)
        setLocalPrefs({ workspaceExpanded: nextOverrides })
        try {
          const saved = await remote('saveSidebarPreferences', { options: { workspaceExpanded: { [workspaceId]: true } } })
          await revealGroupChain(groupId)
          if (saved && saved.ok !== false) await relayStore.refresh()
        } catch { /* local reveal is persisted on this browser */ }
      }
      const toggleWorkspace = async (workspaceId, open) => {
        if (searching) return
        const nextOpen = !open
        const nextOverrides = { ...workspaceOverride, [workspaceId]: nextOpen }
        setWorkspaceOverride(nextOverrides)
        setLocalPrefs({ workspaceExpanded: nextOverrides })
        setBusy('workspace:' + workspaceId)
        try {
          const value = await remote('saveSidebarPreferences', { options: { workspaceExpanded: { [workspaceId]: nextOpen } } })
          if (value && value.ok !== false) await relayStore.refresh()
        } catch (error) {
          showInfo(t('pref.localOnly'))
        } finally {
          setBusy(null)
        }
      }

      const openSession = (row) => {
        if (row.archived) {
          showInfo(t('sidebar.archived'))
          return
        }
        try {
          if (!uiWorkspaceService || typeof uiWorkspaceService.openSession !== 'function') throw new Error('uiWorkspace.openSession is unavailable')
          if (row.workspaceId) revealGroupChain(workspaceGroups[row.workspaceId] || null).catch(showError)
          uiWorkspaceService.openSession(row.id)
        } catch (error) {
          setNotice({ tone: 'error', text: `${t('sidebar.openFailed')}: ${String(error && error.message ? error.message : error)}` })
        }
      }
      const startSession = (workspaceId) => {
        try {
          if (!uiWorkspaceService || typeof uiWorkspaceService.startSession !== 'function') throw new Error('uiWorkspace.startSession is unavailable')
          persistWorkspaceReveal(workspaceId, workspaceGroups[workspaceId] || null).catch(showError)
          uiWorkspaceService.startSession(workspaceId)
        } catch (error) {
          setNotice({ tone: 'error', text: describeError(error) })
        }
      }
      const addWorkspace = async () => {
        setBusy('add-workspace')
        setNotice(null)
        try {
          if (!uiWorkspaceService || typeof uiWorkspaceService.pickDirectory !== 'function') throw new Error('uiWorkspace.pickDirectory is unavailable')
          if (!workspacesService || typeof workspacesService.create !== 'function') throw new Error('workspaces.create is unavailable')
          const picked = await uiWorkspaceService.pickDirectory()
          if (!picked) return
          const created = await workspacesService.create({ path: picked })
          if (created && created.workspaceId && typeof uiWorkspaceService.openWorkspace === 'function') {
            try { await uiWorkspaceService.openWorkspace(created.workspaceId) } catch (error) { showError(error) }
          }
          await relayStore.refresh()
        } catch (error) {
          showError(error)
        } finally {
          setBusy(null)
        }
      }

      const openWorkspaceMenu = (workspaceId, event) => {
        event.preventDefault()
        event.stopPropagation()
        const rect = event.currentTarget.getBoundingClientRect()
        if (event.type === 'contextmenu') {
          const point = Number.isFinite(event.clientX) && Number.isFinite(event.clientY) && (event.clientX !== 0 || event.clientY !== 0)
          const anchor = point
            ? { left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY }
            : { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
          setMenuState({ kind: 'workspace', wsId: workspaceId, mode: 'main', triggerKey: null, anchor })
          return
        }
        const triggerKey = 'more:' + workspaceId
        setMenuState({
          kind: 'workspace', wsId: workspaceId, mode: 'main', triggerKey,
          anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        })
      }
      const openMoreMenu = (event) => {
        event.preventDefault()
        event.stopPropagation()
        const rect = event.currentTarget.getBoundingClientRect()
        setMenuState({
          kind: 'more', triggerKey: 'more:toolbar',
          anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        })
      }
      const openViewOptionsMenu = (event) => {
        event.preventDefault()
        event.stopPropagation()
        const rect = event.currentTarget.getBoundingClientRect()
        setMenuState({
          kind: 'view', triggerKey: 'view:toolbar',
          anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        })
      }

      const assignWorkspace = async (workspace, groupId) => {
        closeMenu(true)
        const share = shareByWorkspace.get(workspace.workspaceId)
        const options = { ...workspaceGroupTarget(workspace.workspaceId, share), groupId }
        await runAction('assign:' + workspace.workspaceId, async () => {
          const assigned = await remote('assignGroup', { options })
          if (assigned && assigned.ok === false) return assigned
          await persistWorkspaceReveal(workspace.workspaceId, groupId)
          return assigned
        }, t('common.updated'))
      }
      const createGroupFor = async (name, parentId = null, assignWorkspaceId = null) => {
        const clean = cleanTitle(name)
        if (!clean) { showError(new Error(t('group.unnamed'))); return }
        setInlineGroup(null)
        const options = parentId ? { title: clean, parentId } : { title: clean }
        await runAction('group-new', async () => {
          const created = await remote('saveGroup', { options })
          if (!created || created.ok === false) return created || { ok: false, error: t('error.generic') }
          if (assignWorkspaceId) {
            const workspace = nativeWorkspaces.find((entry) => String(entry.workspaceId) === String(assignWorkspaceId))
            if (!workspace) return { ok: false, error: t('group.unnamed') }
            const share = shareByWorkspace.get(workspace.workspaceId)
            const assigned = await remote('assignGroup', { options: { ...workspaceGroupTarget(workspace.workspaceId, share), groupId: created.groupId } })
            if (assigned && assigned.ok === false) return { ok: false, error: `${t('error.generic')}: ${assigned.error}` }
            if (parentId) await revealGroupChain(parentId)
            await persistWorkspaceReveal(workspace.workspaceId, created.groupId)
            return assigned
          }
          if (parentId) await revealGroupChain(parentId)
          return created
        }, assignWorkspaceId ? t('sidebar.groupCreated') : t('group.childCreated'))
      }
      const moveExistingGroup = async (groupId, parentId, beforeId = null) => {
        closeMenu(true)
        await runAction('group-move:' + groupId, async () => {
          const moved = await remote('moveGroup', { options: { groupId, parentId, beforeId } })
          if (moved && moved.ok === false) return moved
          if (parentId) await revealGroupChain(parentId)
          return moved
        }, t('group.moved'))
      }
      const moveGroupByOffset = async (groupId, delta) => {
        const target = groupById.get(groupId)
        if (!target) return
        const parentId = target.parentId || null
        const siblings = orderedGroups.filter((entry) => (entry.parentId || null) === parentId && !isGroupEffectivelyHidden(entry.id, groupById))
        const index = siblings.findIndex((entry) => entry.id === groupId)
        if (index < 0) return
        if (delta < 0) {
          const previous = siblings[index - 1]
          if (previous) await moveExistingGroup(groupId, parentId, previous.id)
        } else {
          const next = siblings[index + 1]
          if (!next) return
          const afterNext = siblings[index + 2]
          await moveExistingGroup(groupId, parentId, afterNext ? afterNext.id : null)
        }
      }
      const toggleHiddenGroup = (groupId) => {
        const current = Array.isArray(localPrefs.hiddenGroups) ? localPrefs.hiddenGroups : []
        const next = current.includes(groupId) ? current.filter((id) => id !== groupId) : [...current, groupId]
        setLocalPrefs({ hiddenGroups: next })
        const group = groupById.get(groupId)
        showInfo(next.includes(groupId) ? `${t('group.hideWorkspaces')} · ${group?.title || groupId}` : `${t('group.restoreWorkspaces')} · ${group?.title || groupId}`)
      }
      const renameExistingGroup = async (groupId, title) => {
        const clean = cleanTitle(title)
        if (!clean) { setNotice({ tone: 'error', text: t('group.unnamed') }); return false }
        const changed = await runAction('group-rename:' + groupId, () => remote('saveGroup', { options: { groupId, patch: { title: clean } } }), t('common.saved'))
        return Boolean(changed)
      }
      const deleteExistingGroup = async (group) => {
        const removed = await runAction('group-delete:' + group.id, () => remote('removeGroup', { groupId: group.id }), t('common.removed'))
        return Boolean(removed)
      }
      const registerGroupShare = async (group) => {
        setNotice(null)
        try {
          const candidate = await remote('groupShareCandidate', { groupId: group.id })
          if (!candidate || candidate.ok === false) throw new Error(candidate?.error || t('error.generic'))
          if (candidate.overlapsExisting) throw new Error(t('group.registerOverlap'))
          const created = await runAction('group-share:' + group.id, () => remote('createShare', {
            options: { rootPath: candidate.candidate, title: group.title, groupId: group.id },
          }), t('sidebar.shareRegistered'))
          return created
        } catch (error) {
          showError(error)
          return null
        }
      }
      const renameWorkspace = async (workspace, currentTitle) => {
        const input = window.prompt(t('sidebar.renamePrompt'), currentTitle)
        const name = cleanTitle(input)
        if (!name || name === currentTitle) return
        closeMenu(true)
        await runAction('rename:' + workspace.workspaceId, async () => {
          if (!workspacesService || typeof workspacesService.rename !== 'function') throw new Error('workspaces.rename is unavailable')
          await workspacesService.rename(workspace.workspaceId, name)
          return { ok: true }
        }, t('common.saved'))
      }
      const deleteWorkspace = async (workspace, title) => {
        if (shareByWorkspace.has(workspace.workspaceId)) return
        if (!window.confirm(`${t('sidebar.deleteWorkspaceConfirm')}\n\n${title}`)) return
        closeMenu(true)
        await runAction('delete:' + workspace.workspaceId, async () => {
          if (!workspacesService || typeof workspacesService.delete !== 'function') throw new Error('workspaces.delete is unavailable')
          await workspacesService.delete(workspace.workspaceId)
          return { ok: true }
        }, t('sidebar.workspaceDeleted'))
      }
      const registerShare = async (workspace, title) => {
        closeMenu(true)
        await runAction('share:' + workspace.workspaceId, () => remote('saveShare', {
          share: { rootPath: workspace.path, title, workspaceId: workspace.workspaceId },
        }), t('sidebar.shareRegistered'))
      }
      const toggleShare = async (share, workspaceId) => {
        closeMenu(true)
        const next = share.syncEnabled === false
        await runAction('toggle-share:' + workspaceId, () => remote('saveShare', {
          share: { shareId: share.shareId, syncEnabled: next },
        }), t('common.updated'))
      }
      const syncWorkspace = async (workspace, share) => {
        if (share.syncEnabled === false) return
        closeMenu(true)
        const value = await runAction('sync:' + workspace.workspaceId, () => remote('syncNow', {
          options: { shareId: share.shareId },
        }), null)
        if (value) {
          const outcome = syncOutcomeNotice(value, share)
          setNotice({ tone: outcome.tone, text: outcome.text })
        }
      }
      const archiveAllWorkspaceSessions = async (workspace) => {
        closeMenu(true)
        if (typeof remote !== 'function' || typeof rpcCall !== 'function') {
          showError(new Error(t('sidebar.archiveAllUnavailable'))); return
        }
        await runAction('archive-all:' + workspace.workspaceId, async () => {
          const archived = await remote('archiveAllSessions', { options: { workspaceId: workspace.workspaceId } })
          if (!archived || archived.ok !== true) {
            const error = new Error((archived && archived.error) || t('error.generic'))
            if (archived && archived.code) error.code = archived.code
            if (archived && archived.name) error.name = archived.name
            throw error
          }
          return { ok: true, archivedCount: Array.isArray(archived.sessionIds) ? archived.sessionIds.length : null }
        }, (result) => result && Number.isFinite(result.archivedCount)
          ? `${t('sidebar.archiveAllDone')} · ${result.archivedCount}` : t('sidebar.archiveAllDone'),
        (error) => isWorkspaceArchiveActiveError(error) ? t('sidebar.archiveAllActive') : null)
      }

      const addParentWorkspace = async (workspace) => {
        closeMenu(true)
        const workspaceId = workspace && (workspace.workspaceId ?? workspace.id)
        const currentPath = workspace && typeof workspace.path === 'string' ? workspace.path : ''
        const parentPath = workspaceParentPath(currentPath)
        if (!parentPath) {
          showInfo(t('parent.noParentPath'))
          return
        }
        const normalizedParent = normalizeWorkspacePath(parentPath)
        const existing = nativeWorkspaces.find((entry) => normalizeWorkspacePath(entry.path) === normalizedParent)
        if (existing) {
          try { await persistWorkspaceReveal(existing.workspaceId, workspaceGroups[existing.workspaceId] || null) }
          catch (error) { showError(error) }
          showInfo(t('parent.workspaceExists'))
          return
        }
        if (!workspacesService || typeof workspacesService.create !== 'function') {
          showError(new Error(t('parent.createFailed')))
          return
        }
        setBusy('parent-workspace:' + workspaceId)
        setNotice(null)
        try {
          const created = await workspacesService.create({ path: parentPath })
          const newId = created && (created.workspaceId ?? created.id)
          if (!newId) throw new Error(t('parent.createFailed'))
          const wasKnown = nativeWorkspaceById.has(newId)
          const childGroup = workspaceGroups[workspaceId] || null
          if (!wasKnown && childGroup) {
            const assigned = await remote('assignGroup', { options: { kind: 'workspace', key: newId, groupId: childGroup } })
            if (assigned && assigned.ok === false) {
              await relayStore.refresh()
              setNotice({ tone: 'error', text: `${t('parent.workspacePartial')}: ${assigned.error || ''}` })
              return
            }
          }
          if (!wasKnown) {
            const saved = await remote('saveSidebarPreferences', { options: { workspaceExpanded: { [newId]: true } } })
            if (saved && saved.ok === false) throw new Error(saved.error || t('parent.createFailed'))
          }
          if (childGroup) await revealGroupChain(childGroup)
          await relayStore.refresh()
          showOk(wasKnown ? t('parent.workspaceExists') : t('parent.addedWorkspace'))
        } catch (error) {
          setNotice({ tone: 'error', text: `${t('parent.createFailed')}: ${String(error?.message || error)}` })
        } finally {
          setBusy(null)
        }
      }
      const addParentGroupFor = async (group, name) => {
        const clean = cleanTitle(name)
        if (!clean) { setNotice({ tone: 'error', text: t('group.unnamed') }); return false }
        const value = await runAction('parent-group:' + group.id, async () => {
          const created = await remote('addParentGroup', { options: { groupId: group.id, title: clean } })
          if (!created || created.ok === false) return created || { ok: false, error: t('error.generic') }
          await revealGroupChain(group.id)
          return created
        }, t('parent.addedGroup'))
        return Boolean(value)
      }

      const folderPathFor = (row) => {
        if (!row) return ''
        if (row.workspaceId) {
          const workspace = nativeWorkspaceById.get(row.workspaceId)
          if (workspace && typeof workspace.path === 'string' && workspace.path !== '') return workspace.path
        }
        const summary = sessionSnap && sessionSnap.byId ? sessionSnap.byId[row.id] : null
        return summary && typeof summary.cwd === 'string' && summary.cwd !== '' ? summary.cwd : ''
      }
      const sessionWithAction = async (row, actionId, action, successText) => {
        setBusy('session:' + row.id + ':' + actionId)
        setNotice(null)
        try {
          const value = await action()
          if (value && value.ok === false) throw new Error(value.error?.message || value.error || t('sessionMenu.failed'))
          await relayStore.refresh()
          if (successText) showOk(successText)
          return value === undefined ? true : value
        } catch (error) {
          showError(error)
          return null
        } finally {
          setBusy(null)
        }
      }
      const pinSessionRow = (row) => {
        if (!uiWorkspaceService || typeof uiWorkspaceService[row.pinned ? 'unpinSession' : 'pinSession'] !== 'function') {
          showError(new Error(t('sessionMenu.failed'))); return Promise.resolve(null)
        }
        return sessionWithAction(row, 'pin', () => uiWorkspaceService[row.pinned ? 'unpinSession' : 'pinSession'](row.id), t(row.pinned ? 'sessionMenu.unpinned' : 'sessionMenu.pinned'))
      }
      const archiveSessionRow = async (row) => {
        closeMenu(false)
        if (!uiWorkspaceService || typeof uiWorkspaceService.archiveSession !== 'function') {
          showError(new Error(t('sessionMenu.archiveUnavailable'))); return
        }
        setBusy('session:' + row.id + ':archive')
        setNotice(null)
        try {
          const result = await uiWorkspaceService.archiveSession(row.id)
          if (result && result.ok === false) throw new Error(result.error?.message || result.error || t('sessionMenu.failed'))
          await relayStore.refresh()
          showOk(t('sessionMenu.archived'))
        } catch (error) {
          if (error && error.name === 'WorkspaceArchiveError') {
            setDialog({ kind: 'archiveConfirm', row })
          } else {
            showError(error)
          }
        } finally {
          setBusy(null)
        }
      }
      const confirmRunningArchive = async (row) => {
        const done = await sessionWithAction(row, 'archive-stop', () => uiWorkspaceService.archiveSession(row.id, { stopActivity: true }), t('sessionMenu.archived'))
        if (done) setDialog(null)
      }
      const unarchiveSessionRow = (row) => {
        if (!uiWorkspaceService || typeof uiWorkspaceService.unarchiveSession !== 'function') {
          showError(new Error(t('sessionMenu.archiveUnavailable'))); return Promise.resolve(null)
        }
        closeMenu(false)
        return sessionWithAction(row, 'unarchive', () => uiWorkspaceService.unarchiveSession(row.id), t('sessionMenu.unarchived'))
      }
      const forkSessionRow = (row) => {
        closeMenu(false)
        if (!uiWorkspaceService || typeof uiWorkspaceService.forkSession !== 'function') {
          showError(new Error(t('sessionMenu.forkUnavailable'))); return Promise.resolve(null)
        }
        return sessionWithAction(row, 'fork', () => uiWorkspaceService.forkSession(row.id, undefined, { allowMigration: false }), t('sessionMenu.forked'))
      }
      const copySessionId = async (row) => {
        closeMenu(false)
        try {
          if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error(t('sessionMenu.copyFailed'))
          await navigator.clipboard.writeText(row.id)
          showOk(t('sessionMenu.copied'))
        } catch (error) {
          showError(error?.message === t('sessionMenu.copyFailed') ? error : new Error(t('sessionMenu.copyFailed')))
        }
      }
      const toggleReadState = async (row) => {
        closeMenu(false)
        const entry = sessionStatusMap && typeof sessionStatusMap.get === 'function' ? sessionStatusMap.get(row.id) : null
        const unread = !(entry && entry.completionUnread === true)
        if (!sessionStatusService || typeof sessionStatusService.mark !== 'function') {
          showError(new Error(t('sessionMenu.failed'))); return
        }
        await sessionWithAction(row, 'read', () => sessionStatusService.mark(row.id, unread), t(unread ? 'sessionMenu.markedUnread' : 'sessionMenu.markedRead'))
      }
      const openSessionFolder = async (row) => {
        closeMenu(false)
        const path = folderPathFor(row)
        if (!desktopFilesService || typeof desktopFilesService.open !== 'function' || path === '') {
          showInfo(t('sessionMenu.openUnavailable')); return
        }
        try {
          const result = await desktopFilesService.open({ path })
          if (result && result.ok === false) throw new Error(result.error?.message || result.error || t('sessionMenu.openFailed'))
        } catch (error) {
          setNotice({ tone: 'error', text: `${t('sessionMenu.openFailed')}: ${String(error?.message || error)}` })
        }
      }
      const openWorkspaceFolder = async (workspace) => {
        closeMenu(true)
        const path = workspace && typeof workspace.path === 'string' ? workspace.path : ''
        if (!desktopFilesService || typeof desktopFilesService.open !== 'function' || path === '') {
          showInfo(t('sessionMenu.openUnavailable')); return
        }
        try {
          const result = await desktopFilesService.open({ path })
          if (result && result.ok === false) throw new Error(result.error?.message || result.error || t('sessionMenu.openFailed'))
        } catch (error) {
          setNotice({ tone: 'error', text: `${t('sessionMenu.openFailed')}: ${String(error?.message || error)}` })
        }
      }
      const openRenameDialog = (row) => {
        closeMenu(false)
        const summary = sessionSnap && sessionSnap.byId ? sessionSnap.byId[row.id] : null
        setDialog({ kind: 'sessionRename', row, initial: summary && summary.title ? summary.title.trim() : '' })
      }
      const commitSessionRename = async (row, name) => {
        const renamed = await sessionWithAction(row, 'rename', async () => {
          if (!sessionsService || typeof sessionsService.using !== 'function') throw new Error(t('sessionMenu.failed'))
          const result = await sessionsService.using(row.id, { source: 'workspaceOperation' }, (reference) => reference.binding.session.rename(name))
          if (result && result.ok === false) throw new Error(result.error?.message || result.error || t('sessionMenu.failed'))
          return result
        }, t('sessionMenu.renamed'))
        if (renamed) setDialog(null)
      }

      const openSessionMenu = (row, event) => {
        event.preventDefault()
        event.stopPropagation()
        const rect = event.currentTarget.getBoundingClientRect()
        setMenuState({
          kind: 'session', sessionId: row.id, triggerKey: 'session-more:' + row.id,
          anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        })
      }

      const performDragDrop = async (source, action) => {
        if (!action) return
        if (source.kind === 'workspace') {
          const workspace = nativeWorkspaces.find((entry) => entry.workspaceId === source.id)
          if (!workspace) return
          const share = shareByWorkspace.get(workspace.workspaceId)
          const options = { ...workspaceGroupTarget(workspace.workspaceId, share), groupId: action.groupId }
          await runAction('drag-workspace:' + workspace.workspaceId, async () => {
            const assigned = await remote('assignGroup', { options })
            if (assigned && assigned.ok === false) return assigned
            await persistWorkspaceReveal(workspace.workspaceId, action.groupId)
            return assigned
          }, t('drag.done'))
          return
        }
        if (source.kind === 'group' && action.type === 'moveGroup') {
          await runAction('group-move:' + source.id, async () => {
            const moved = await remote('moveGroup', { options: { groupId: source.id, parentId: action.parentId, beforeId: action.beforeId } })
            if (moved && moved.ok === false) return moved
            if (action.parentId) await revealGroupChain(action.parentId)
            return moved
          }, t('drag.done'))
        }
      }

      const beginLongPress = (event, kind, id, label, options = {}) => {
        if (Boolean(busy) || dragRef.current) return
        if (event.pointerType === 'mouse' && event.button !== 0) return
        if (event.isPrimary === false) return
        if (options.immediate) { try { event.preventDefault(); event.stopPropagation() } catch { /* synthetic event */ } }
        const handle = event.currentTarget
        const d = {
          pointerId: event.pointerId, kind, id, label, startX: event.clientX, startY: event.clientY,
          active: false, drop: null, hover: null, timer: null, autoTimer: null, autoId: null, scrollRaf: null, cleanup: null,
        }
        const swallow = (clickEvent) => {
          if (!dragSuppressClickRef.current) return
          clickEvent.preventDefault()
          clickEvent.stopPropagation()
          clickEvent.stopImmediatePropagation()
          dragSuppressClickRef.current = false
        }
        const clearAuto = () => {
          if (d.autoTimer) { clearTimeout(d.autoTimer); d.autoTimer = null }
          d.autoId = null
        }
        const tickScroll = () => {
          if (dragRef.current !== d || !d.active) { d.scrollRaf = null; return }
          const list = rootRef.current ? rootRef.current.querySelector('.kwr-sb-list') : null
          if (list) {
            const rect = list.getBoundingClientRect()
            if (d.lastY < rect.top + 36) list.scrollTop -= 14
            else if (d.lastY > rect.bottom - 36) list.scrollTop += 14
          }
          d.scrollRaf = requestAnimationFrame(tickScroll)
        }
        const cleanup = (keepSuppress) => {
          if (d.timer) clearTimeout(d.timer)
          const autoToClear = d.autoId
          clearAuto()
          if (d.scrollRaf) cancelAnimationFrame(d.scrollRaf)
          d.scrollRaf = null
          try { handle.releasePointerCapture?.(d.pointerId) } catch { /* capture may not have been taken */ }
          document.removeEventListener('pointermove', onMove, true)
          document.removeEventListener('pointerup', onUp, true)
          document.removeEventListener('pointercancel', onCancel, true)
          document.removeEventListener('keydown', onKey, true)
          document.removeEventListener('contextmenu', onContext, true)
          document.removeEventListener('wheel', onWheel, true)
          window.removeEventListener('blur', onCancel)
          try { document.documentElement.classList.remove('kwr-sb-dragging') } catch { /* noop */ }
          if (autoToClear) {
            setExpandedOverride((current) => { const next = { ...current }; delete next[autoToClear]; return next })
          }
          if (dragRef.current === d) dragRef.current = null
          if (keepSuppress) setTimeout(() => { document.removeEventListener('click', swallow, true); dragSuppressClickRef.current = false }, 0)
          else document.removeEventListener('click', swallow, true)
        }
        d.cleanup = cleanup
        const rawHit = (x, y) => {
          const at = document.elementFromPoint(x, y)
          if (!at) return null
          const zone = at.closest('[data-kwr-dropzone]')
          if (zone) return { kind: 'root', id: null, ratio: 0.5 }
          const row = at.closest('[data-kwr-drop]')
          if (!row) return null
          const hitKind = row.getAttribute('data-kwr-drop') === 'group' ? 'group' : 'workspace'
          const rect = row.getBoundingClientRect()
          return { kind: hitKind, id: row.getAttribute('data-kwr-id'), ratio: rect.height > 0 ? (y - rect.top) / rect.height : 0.5 }
        }
        const onMove = (moveEvent) => {
          if (moveEvent.pointerId !== d.pointerId) return
          const distance = Math.hypot(moveEvent.clientX - d.startX, moveEvent.clientY - d.startY)
          if (!d.active) {
            if (distance > 6) cleanup(false)
            return
          }
          moveEvent.preventDefault()
          d.lastX = moveEvent.clientX
          d.lastY = moveEvent.clientY
          const raw = rawHit(d.lastX, d.lastY)
          const action = raw ? resolveDragDrop({ kind: d.kind, id: d.id }, raw, {
            groups, workspaceGroups, workspaceIds: new Set(nativeWorkspaces.map((workspace) => workspace.workspaceId)),
          }) : null
          const hover = raw ? {
            kind: raw.kind, id: raw.id, valid: Boolean(action),
            pos: raw.kind === 'group' && d.kind === 'group' ? (raw.ratio < 0.25 ? 'before' : raw.ratio > 0.75 ? 'after' : 'into') : (action ? 'into' : 'invalid'),
          } : null
          d.drop = action
          d.hover = hover
          if (!hover || !hover.valid || raw.kind !== 'group') clearAuto()
          else if (d.autoId !== raw.id) {
            clearAuto()
            const group = groupById.get(raw.id)
            if (group && group.collapsed) {
              d.autoId = raw.id
              d.autoTimer = setTimeout(() => {
                d.autoTimer = null
                const targetId = d.autoId
                if (targetId) {
                  setExpandedOverride((current) => ({ ...current, [targetId]: true }))
                }
              }, 600)
            }
          }
          setDrag({ active: true, kind: d.kind, id: d.id, label: d.label, x: d.lastX, y: d.lastY, drop: action, hover })
        }
        const finishActive = (drop) => {
          const source = { kind: d.kind, id: d.id }
          cleanup(true)
          setDrag(null)
          if (drop) performDragDrop(source, drop)
        }
        const onUp = (upEvent) => {
          if (upEvent.pointerId !== d.pointerId) return
          if (!d.active) { cleanup(false); return }
          upEvent.preventDefault()
          dragSuppressClickRef.current = true
          finishActive(d.drop)
        }
        const onCancel = (cancelEvent) => {
          if (cancelEvent && cancelEvent.pointerId !== undefined && cancelEvent.pointerId !== d.pointerId) return
          const wasActive = d.active
          cleanup(false)
          setDrag(null)
          if (wasActive) setNotice({ tone: 'info', text: t('drag.cancel') })
        }
        const onKey = (keyEvent) => {
          if (keyEvent.key === 'Escape' && dragRef.current === d) {
            keyEvent.preventDefault(); keyEvent.stopPropagation()
            onCancel()
          }
        }
        const onContext = (contextEvent) => { if (d.active) contextEvent.preventDefault() }
        const onWheel = () => { if (!d.active) cleanup(false) }
        dragRef.current = d
        document.addEventListener('pointermove', onMove, { capture: true, passive: false })
        document.addEventListener('pointerup', onUp, true)
        document.addEventListener('pointercancel', onCancel, true)
        document.addEventListener('keydown', onKey, true)
        document.addEventListener('contextmenu', onContext, true)
        document.addEventListener('wheel', onWheel, { capture: true, passive: true })
        window.addEventListener('blur', onCancel)
        d.timer = setTimeout(() => {
          d.timer = null
          if (dragRef.current !== d || Boolean(busy)) return
          d.active = true
          d.lastX = d.startX
          d.lastY = d.startY
          try { handle.setPointerCapture?.(d.pointerId) } catch { /* optional */ }
          try { document.documentElement.classList.add('kwr-sb-dragging') } catch { /* noop */ }
          document.addEventListener('click', swallow, true)
          d.scrollRaf = requestAnimationFrame(tickScroll)
          setDrag({ active: true, kind: d.kind, id: d.id, label: d.label, x: d.startX, y: d.startY, drop: null, hover: null })
        }, options.immediate ? 0 : 350)
      }

      useEffect(() => () => {
        const active = dragRef.current
        if (active && typeof active.cleanup === 'function') active.cleanup(false)
        if (pickerOpenRef.current) clearTimeout(pickerOpenRef.current)
        if (pickerCloseRef.current) clearTimeout(pickerCloseRef.current)
      }, [])

      const renderSession = (row, depth) => {
        const summary = sessionSnap && sessionSnap.byId ? sessionSnap.byId[row.id] : null
        const statusEntry = sessionStatusMap && typeof sessionStatusMap.get === 'function' ? sessionStatusMap.get(row.id) : null
        const sessionActivity = {
          tier: recencyTier(summary?.updatedAt, activityNow, { tiers: 16 }),
          latest: Number(summary?.updatedAt) || 0,
          activity: row.running || summary?.running ? 'running' : (statusEntry && statusEntry.completionUnread === true ? 'completed' : 'idle'),
        }
        const menuOpen = Boolean(menu && menu.kind === 'session' && menu.sessionId === row.id)
        const goalProgress = goalProgressOf(summary)
        return h('div', {
          key: 'session:' + row.id, role: 'treeitem', className: 'kwr-sb-row kwr-sb-session-row',
          style: { '--kwr-depth': Math.min(depth, 5), '--kwr-rec-w': `${50 - 5 * Math.min(depth, 5)}%` }, 'aria-level': depth + 1,
          'aria-label': `${row.label}${row.running ? ' · ' + t('sidebar.running') : ''}${row.pinned ? ' · ' + t('sidebar.pinned') : ''}`,
          'aria-selected': row.selected ? 'true' : 'false',
          'data-selected': row.selected ? 'true' : 'false',
          'data-archived': row.archived ? 'true' : 'false',
          'data-menu-open': menuOpen ? 'true' : 'false',
          'data-recency': sessionActivity.tier, 'data-activity': sessionActivity.activity, title: recencyTitle(sessionActivity),
        }, [
          h('button', {
            key: 'main', type: 'button', className: 'kwr-sb-session-main', title: row.tooltip,
            'aria-disabled': row.archived ? 'true' : undefined,
            onClick: () => openSession(row),
          }, [
            h('span', { key: 'branch', className: 'kwr-sb-branch', 'aria-hidden': true }, h(SvgIcon, { name: 'branch', size: 12 })),
            h('span', { key: 'label', className: 'kwr-sb-session-label' }, row.label),
            row.running && h('span', { key: 'running', className: 'kwr-sb-run', 'aria-hidden': true }),
            row.pinned && h('span', { key: 'pinned', className: 'kwr-sb-pin', 'aria-hidden': true }, h(SvgIcon, { name: 'pin', size: 12 })),
          ]),
          h('span', { key: 'actions', className: 'kwr-sb-session-actions', onMouseDown: (event) => event.stopPropagation() }, [
            h('button', {
              key: 'more', type: 'button', className: 'kwr-sb-iconbtn kwr-sb-primary-action', title: t('sessionMenu.more'),
              'aria-label': `${t('sessionMenu.more')}: ${row.label}`, 'aria-haspopup': 'menu', 'aria-expanded': menuOpen ? 'true' : 'false',
              ref: (element) => {
                if (element) triggerRefs.current.set('session-more:' + row.id, element)
                else triggerRefs.current.delete('session-more:' + row.id)
              },
              onMouseDown: (event) => event.stopPropagation(),
              onClick: (event) => openSessionMenu(row, event),
            }, h(SvgIcon, { name: 'more', size: 14 })),
          ]),
          sessionActivity.activity === 'running' && goalProgress != null
            && h('span', {
              key: 'progress', className: 'kwr-sb-progress', 'aria-hidden': true,
              style: { '--kwr-progress-pct': `${Math.round(goalProgress * 1000) / 10}%` },
            }),
        ])
      }

      const dropAttribute = (kind, id) => {
        if (!drag || !drag.active || !drag.hover || drag.hover.kind !== kind || drag.hover.id !== id) return undefined
        return drag.hover.valid ? drag.hover.pos : 'invalid'
      }

      const renderWorkspace = (node, depth) => {
        const open = searching || workspaceExpanded(node.id)
        const activity = activityFor(node)
        const menuOpen = Boolean(menu && menu.kind === 'workspace' && menu.wsId === node.id)
        const childWorkspaces = Array.isArray(node.children) ? node.children : []
        const hasContent = node.sessions.length > 0 || childWorkspaces.length > 0
        const visible = node.sessions.slice(0, sidebarView.overflowThreshold)
        const rest = node.sessions.slice(sidebarView.overflowThreshold)
        return h('div', { key: node.key, role: 'none' }, [
          h('div', {
            key: 'row', className: 'kwr-sb-row kwr-sb-workspace-row', role: 'treeitem', 'aria-level': depth + 1,
            'aria-expanded': open ? 'true' : 'false', style: { '--kwr-depth': Math.min(depth, 5), '--kwr-rec-w': `${50 - 5 * Math.min(depth, 5)}%` },
            'data-clickable': 'true', 'data-menu-open': menuOpen ? 'true' : 'false',
            'data-recency': activity.tier, 'data-activity': activity.activity, title: recencyTitle(activity),
            'data-kwr-drop': 'workspace', 'data-kwr-id': node.id,
            'data-drop': dropAttribute('workspace', node.id),
            'data-drag-source': dragSource && dragSource.kind === 'workspace' && dragSource.id === node.id ? 'true' : undefined,
            onContextMenu: (event) => openWorkspaceMenu(node.id, event),
          }, [
            h('button', {
              key: 'grip', type: 'button', className: 'kwr-sb-iconbtn kwr-sb-primary-action kwr-sb-grip', title: t('drag.gripWorkspace', { name: node.title }),
              'aria-label': `${t('drag.gripWorkspace', { name: node.title })}`, disabled: Boolean(busy),
              onMouseDown: (event) => event.stopPropagation(),
              onPointerDown: (event) => beginLongPress(event, 'workspace', node.id, node.title, { immediate: true }),
            }, h(SvgIcon, { name: 'grip', size: 14 })),
            h('button', {
              key: 'main', type: 'button', className: 'kwr-sb-main', title: node.path || node.title,
              'data-kwr-drag-handle': 'workspace',
              onPointerDown: (event) => beginLongPress(event, 'workspace', node.id, node.title),
              onClick: () => toggleWorkspace(node.id, open),
            }, [
              h('span', { key: 'chev', className: 'kwr-sb-chev', 'data-open': open ? 'true' : 'false', 'data-empty': hasContent ? 'false' : 'true', 'aria-hidden': true }, h(SvgIcon, { name: 'chevron', size: 12 })),
              h('span', { key: 'folder', className: 'kwr-sb-folder', 'aria-hidden': true }, h(SvgIcon, { name: 'folder', size: 14 })),
              h('span', { key: 'title', className: 'kwr-sb-title kwr-sb-workspace-title' }, node.title),
            ]),
            h('span', { key: 'actions', className: 'kwr-sb-actions' }, [
              h('button', {
                key: 'new', type: 'button', className: 'kwr-sb-iconbtn', title: t('sidebar.newSessionIn'),
                'aria-label': `${t('sidebar.newSessionIn')}: ${node.title}`, disabled: Boolean(busy),
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => { event.stopPropagation(); startSession(node.id) },
              }, h(SvgIcon, { name: 'plus', size: 14 })),
              h('button', {
                key: 'parent', type: 'button', className: 'kwr-sb-iconbtn', title: t('parent.addWorkspace'),
                'aria-label': `${t('parent.addWorkspace')}: ${node.title}`, disabled: Boolean(busy) || workspaceParentPath(node.path) === null,
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => { event.stopPropagation(); addParentWorkspace(node) },
              }, h(SvgIcon, { name: 'folderUp', size: 14 })),
              h('button', {
                key: 'copy-path', type: 'button', className: 'kwr-sb-iconbtn', title: node.path ? `${t('path.copy')}: ${node.path}` : t('path.none'),
                'aria-label': `${t('path.copy')}: ${node.title}`, disabled: !node.path,
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => { event.stopPropagation(); copyWorkspacePath(node) },
              }, h(SvgIcon, { name: 'copy', size: 14 })),
              h('button', {
                key: 'more', type: 'button', className: 'kwr-sb-iconbtn kwr-sb-primary-action', title: t('sidebar.moreFor'),
                'aria-label': `${t('sidebar.moreFor')}: ${node.title}`, 'aria-haspopup': 'menu',
                'aria-expanded': menuOpen ? 'true' : 'false',
                ref: (element) => {
                  if (element) triggerRefs.current.set('more:' + node.id, element)
                  else triggerRefs.current.delete('more:' + node.id)
                },
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => openWorkspaceMenu(node.id, event),
              }, h(SvgIcon, { name: 'more' })),
            ]),
          ]),
          open && h('div', { key: 'children', role: 'group' },
            hasContent
              ? [
                ...childWorkspaces.map((child) => renderWorkspace(child, depth + 1)),
                ...visible.map((row) => renderSession(row, depth + 1)),
                ...(rest.length > 0 ? [renderBucket('bucket:overflow:' + node.id, t('sidebar.moreSessions', { count: rest.length }), rest.length, rest.map((row) => renderSession(row, depth + 2)), depth + 1)] : []),
              ]
              : (searching || sidebarView.archivedFilter === 'only' ? null : h('div', { className: 'kwr-sb-empty' }, t('sidebar.noSessions')))),
        ])
      }

      const renderGroup = (group, depth) => {
        const open = isGroupOpen(group)
        const activity = activityFor(group)
        const siblings = orderedGroups.filter((entry) => (entry.parentId || null) === (group.parentId || null) && !isGroupEffectivelyHidden(entry.id, groupById))
        const siblingIndex = siblings.findIndex((entry) => entry.id === group.id)
        const menuOpen = Boolean(menu && menu.kind === 'group' && menu.groupId === group.id)
        const raw = groupById.get(group.id) || group
        return h('div', { key: group.key, role: 'none' }, [
          h('div', {
            key: 'row', className: 'kwr-sb-row kwr-sb-group-row', role: 'treeitem', 'aria-level': depth + 1,
            'aria-expanded': open ? 'true' : 'false', 'data-clickable': 'true',
            'data-depth-zero': depth === 0 ? 'true' : undefined,
            'data-menu-open': menuOpen ? 'true' : 'false', style: { '--kwr-depth': Math.min(depth, 5), '--kwr-rec-w': `${50 - 5 * Math.min(depth, 5)}%` },
            'data-recency': activity.tier, 'data-activity': activity.activity, title: recencyTitle(activity),
            'data-kwr-drop': 'group', 'data-kwr-id': group.id,
            'data-drop': dropAttribute('group', group.id),
            'data-drag-source': dragSource && dragSource.kind === 'group' && dragSource.id === group.id ? 'true' : undefined,
          }, [
            h('button', {
              key: 'grip', type: 'button', className: 'kwr-sb-iconbtn kwr-sb-primary-action kwr-sb-grip', title: t('drag.gripGroup', { name: group.title }),
              'aria-label': `${t('drag.gripGroup', { name: group.title })}`, disabled: Boolean(busy),
              onMouseDown: (event) => event.stopPropagation(),
              onPointerDown: (event) => beginLongPress(event, 'group', group.id, group.title, { immediate: true }),
            }, h(SvgIcon, { name: 'grip', size: 14 })),
            h('button', {
              key: 'main', type: 'button', className: 'kwr-sb-main',
              disabled: searching,
              'data-kwr-drag-handle': 'group',
              onPointerDown: (event) => beginLongPress(event, 'group', group.id, group.title),
              onClick: () => toggleGroup(group, open),
            }, [
              h('span', { key: 'chev', className: 'kwr-sb-chev', 'data-open': open ? 'true' : 'false', 'data-empty': group.children.length === 0 ? 'true' : 'false', 'aria-hidden': true }, h(SvgIcon, { name: 'chevron', size: 12 })),
              h('span', { key: 'dot', className: 'kwr-sb-dot', style: group.color ? { background: group.color } : undefined, 'aria-hidden': true }),
              h('span', { key: 'title', className: 'kwr-sb-title kwr-sb-group-title' }, group.title),
            ]),
            h('span', { key: 'actions', className: 'kwr-sb-actions' }, [
              h('button', {
                key: 'up', type: 'button', className: 'kwr-sb-iconbtn', title: t('group.moveUp'),
                'aria-label': `${t('group.moveUp')}: ${group.title}`, disabled: Boolean(busy) || siblingIndex <= 0,
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => { event.stopPropagation(); moveGroupByOffset(group.id, -1) },
              }, h(SvgIcon, { name: 'arrowUp', size: 14 })),
              h('button', {
                key: 'down', type: 'button', className: 'kwr-sb-iconbtn', title: t('group.moveDown'),
                'aria-label': `${t('group.moveDown')}: ${group.title}`, disabled: Boolean(busy) || siblingIndex < 0 || siblingIndex >= siblings.length - 1,
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => { event.stopPropagation(); moveGroupByOffset(group.id, 1) },
              }, h(SvgIcon, { name: 'arrowDown', size: 14 })),
              h('button', {
                key: 'hide', type: 'button', className: 'kwr-sb-iconbtn', title: t('group.hideWorkspaces'),
                'aria-label': `${t('group.hideWorkspaces')}: ${group.title}`, disabled: Boolean(busy),
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => { event.stopPropagation(); toggleHiddenGroup(group.id) },
              }, h(SvgIcon, { name: 'eyeOff', size: 14 })),
              h('button', {
                key: 'child', type: 'button', className: 'kwr-sb-iconbtn', title: t('group.newChild'),
                'aria-label': `${t('group.newChild')}: ${group.title}`, disabled: Boolean(busy),
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => {
                  event.stopPropagation()
                  setExpandedOverride((current) => ({ ...current, [group.id]: true }))
                  setInlineGroup({ parentId: group.id, assignWorkspaceId: null, scope: 'sidebar' })
                },
              }, h(SvgIcon, { name: 'plus', size: 14 })),
              h('button', {
                key: 'parent', type: 'button', className: 'kwr-sb-iconbtn', title: t('parent.addGroup'),
                'aria-label': `${t('parent.addGroup')}: ${group.title}`, disabled: Boolean(busy),
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => {
                  event.stopPropagation()
                  setDialog({ kind: 'addParentGroup', group: raw })
                },
              }, h(SvgIcon, { name: 'folderUp', size: 14 })),
              h('button', {
                key: 'more', type: 'button', className: 'kwr-sb-iconbtn kwr-sb-primary-action', title: t('group.actions'),
                'aria-label': `${t('group.actions')}: ${group.title}`, 'aria-haspopup': 'menu', 'aria-expanded': menuOpen ? 'true' : 'false',
                ref: (element) => {
                  if (element) triggerRefs.current.set('group-more:' + group.id, element)
                  else triggerRefs.current.delete('group-more:' + group.id)
                },
                onMouseDown: (event) => event.stopPropagation(),
                onClick: (event) => {
                  event.preventDefault(); event.stopPropagation()
                  const rect = event.currentTarget.getBoundingClientRect()
                  setMenuState({
                    kind: 'group', groupId: group.id, mode: 'main', triggerKey: 'group-more:' + group.id,
                    anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
                  })
                },
              }, h(SvgIcon, { name: 'more' })),
            ]),
          ]),
          open && h('div', { key: 'children', role: 'group' },
            [
              inlineGroup && inlineGroup.scope === 'sidebar' && inlineGroup.parentId === group.id
                && h(InlineInput, {
                  key: 'inline-child', placeholder: t('group.childName'), label: t('group.childName'), busy: busy === 'group-new',
                  onSubmit: (name) => createGroupFor(name, group.id, inlineGroup.assignWorkspaceId),
                  onCancel: () => {
                    setInlineGroup(null)
                    setExpandedOverride((current) => { const next = { ...current }; delete next[group.id]; return next })
                  },
                }),
              ...group.children.map((child) => child.type === 'group' ? renderGroup(child, depth + 1) : renderWorkspace(child, depth + 1)),
            ]),
        ])
      }

      const renderBucket = (key, title, count, children, depth) => {
        const open = isBucketOpen(key)
        const isOverflow = key.startsWith('bucket:overflow:')
        return h('div', { key, role: 'none' }, [
          h('div', {
            key: 'row', className: 'kwr-sb-row kwr-sb-bucket-row', role: 'treeitem', 'aria-level': depth + 1,
            'aria-expanded': open ? 'true' : 'false', 'data-clickable': 'true',
            style: { '--kwr-depth': Math.min(depth, 5) },
          }, [
            h('button', { key: 'main', type: 'button', className: 'kwr-sb-main', onClick: () => (isOverflow ? toggleOverflow(key) : toggleCollapsed(key)) }, [
              h('span', { key: 'chev', className: 'kwr-sb-chev', 'data-open': open ? 'true' : 'false', 'aria-hidden': true }, h(SvgIcon, { name: 'chevron', size: 12 })),
              h('span', { key: 'mark', className: 'kwr-sb-bucket-mark', 'aria-hidden': true }),
              h('span', { key: 'title', className: 'kwr-sb-title kwr-sb-bucket-title' }, title),
              count > 0 && h('span', { key: 'count', className: 'kwr-sb-count' }, String(count)),
            ]),
          ]),
          open && h('div', { key: 'children', role: 'group' }, children),
        ])
      }

      const groupIdOf = (workspaceId) => {
        const candidate = workspaceGroups[workspaceId]
        return candidate && orderedGroups.some((entry) => entry.id === candidate) ? candidate : null
      }
      const menuWorkspace = menu && menu.kind === 'workspace'
        ? nativeWorkspaces.find((workspace) => String(workspace.workspaceId) === String(menu.wsId))
        : null

      const cancelPickerClose = () => {
        if (pickerCloseRef.current) { clearTimeout(pickerCloseRef.current); pickerCloseRef.current = null }
      }
      const schedulePickerClose = (delay = 260) => {
        cancelPickerClose()
        pickerCloseRef.current = setTimeout(() => {
          pickerCloseRef.current = null
          const current = menuRef.current
          if (!current || current.kind !== 'workspace' || !current.picker || current.picker.pinned) return
          setMenuState({ ...current, picker: null })
        }, delay)
      }
      const openPickerRoot = (anchor, delay = 140, pinned = false) => {
        if (pickerOpenRef.current) clearTimeout(pickerOpenRef.current)
        cancelPickerClose()
        pickerOpenRef.current = setTimeout(() => {
          pickerOpenRef.current = null
          const current = menuRef.current
          if (!current || current.kind !== 'workspace') return
          if (current.picker && pinned === current.picker.pinned) return
          setMenuState({ ...current, picker: { chain: [{ parentId: null, anchor }], pinned } })
        }, delay)
      }
      const openPickerChild = (levelIndex, group, anchor, delay = 140, pinned = false) => {
        if (pickerOpenRef.current) clearTimeout(pickerOpenRef.current)
        cancelPickerClose()
        pickerOpenRef.current = setTimeout(() => {
          pickerOpenRef.current = null
          const current = menuRef.current
          if (!current || current.kind !== 'workspace' || !current.picker) return
          const chain = [...current.picker.chain.slice(0, levelIndex + 1), { parentId: group.id, anchor }]
          const already = current.picker.chain.length === chain.length && current.picker.chain[levelIndex + 1]?.parentId === group.id
          if (already && !pinned) return
          setMenuState({ ...current, picker: { chain, pinned: pinned || current.picker.pinned } })
          if (pinned && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => {
            const pane = document.querySelector(`[data-kwr-flyout-level="${levelIndex + 1}"]`)
            const first = pane && pane.querySelector('[role="menuitemradio"]:not(:disabled), [role="menuitem"]:not(:disabled)')
            if (first && typeof first.focus === 'function') first.focus()
          })
        }, delay)
      }
      const collapsePickerTo = (levelIndex) => {
        if (pickerOpenRef.current) { clearTimeout(pickerOpenRef.current); pickerOpenRef.current = null }
        const current = menuRef.current
        if (!current || !current.picker || current.picker.chain.length <= levelIndex + 1) return
        setMenuState({ ...current, picker: { ...current.picker, chain: current.picker.chain.slice(0, levelIndex + 1) } })
      }
      const findSessionRow = (id) => {
        const walk = (groupsList) => {
          for (const group of groupsList || []) {
            for (const child of group.children || []) {
              if (child.type === 'group') {
                const hit = walk([child])
                if (hit) return hit
              } else {
                const row = child.sessions && child.sessions.find((entry) => entry.id === id)
                if (row) return row
              }
            }
          }
          return null
        }
        for (const workspace of [...model.ungrouped, ...flattenWorkspaceNodes(model.groups)]) {
          const row = workspace.sessions.find((entry) => entry.id === id)
          if (row) return row
        }
        return model.unassigned.find((entry) => entry.id === id) || walk(model.groups) || null
      }

      const renderSessionMenu = () => {
        if (!menu || menu.kind !== 'session') return null
        const row = findSessionRow(menu.sessionId)
        if (!row) return null
        const entry = sessionStatusMap && typeof sessionStatusMap.get === 'function' ? sessionStatusMap.get(row.id) : null
        const readAvailable = Boolean(sessionStatusService && typeof sessionStatusService.mark === 'function' && typeof sessionStatusService.getSnapshot === 'function')
        const nativeWorkspace = row.workspaceId ? nativeWorkspaceById.get(row.workspaceId) : null
        const shareAvailable = Boolean(nativeWorkspace && typeof nativeWorkspace.path === 'string' && nativeWorkspace.path !== '')
        const alreadyShared = Boolean(row.workspaceId && shareByWorkspace.has(row.workspaceId))
        const items = sessionMenuModel({
          archived: row.archived,
          pinned: row.pinned,
          readAvailable,
          readReady: sessionStatusReady === true,
          unread: Boolean(entry && entry.completionUnread === true),
          forkAvailable: Boolean(uiWorkspaceService && typeof uiWorkspaceService.forkSession === 'function'),
          folderAvailable: Boolean(desktopFilesService && typeof desktopFilesService.open === 'function' && folderPathFor(row) !== ''),
          shareAvailable, alreadyShared,
        })
        const run = (id) => {
          if (id === 'pin') pinSessionRow(row)
          else if (id === 'rename') openRenameDialog(row)
          else if (id === 'read') toggleReadState(row)
          else if (id === 'fork') forkSessionRow(row)
          else if (id === 'copyId') copySessionId(row)
          else if (id === 'openFolder') openSessionFolder(row)
          else if (id === 'registerShare') {
            if (nativeWorkspace && !alreadyShared) registerShare(nativeWorkspace, cleanTitle(nativeWorkspace.title) || pathBaseName(nativeWorkspace.path) || nativeWorkspace.path)
          }
          else if (id === 'archive') { if (row.archived) unarchiveSessionRow(row); else archiveSessionRow(row) }
        }
        const children = [h('div', { key: 'head', className: 'kwr-sb-subhead' }, row.label)]
        for (const item of items) {
          if (item.separatorBefore) children.push(h('div', { key: 'sep:' + item.id, className: 'kwr-sb-sep', role: 'separator' }))
          children.push(h(MenuItem, {
            key: item.id, icon: item.icon, label: t(item.labelKey), disabled: Boolean(busy) || Boolean(item.disabled),
            meta: item.metaKey ? t(item.metaKey) : undefined,
            onClick: () => run(item.id),
          }))
        }
        return h(PopupMenu, { key: 'session-menu', anchor: menu.anchor, trigger: triggerRefs.current.get(menu.triggerKey), width: 258, label: `${t('sessionMenu.more')}: ${row.label}`, onClose: closeMenu }, children)
      }

      const renderGroupPickerFlyouts = () => {
        if (!menu || menu.kind !== 'workspace' || !menu.picker) return null
        const workspace = nativeWorkspaces.find((entry) => entry.workspaceId === menu.wsId)
        if (!workspace) return null
        const currentGroup = groupIdOf(workspace.workspaceId)
        const disabled = Boolean(busy)
        const aliveGroups = groups.filter((group) => group && group.id && !group.deleted)
        const childrenOf = (parentId) => aliveGroups.filter((group) => (group.parentId || null) === parentId)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.title || '').localeCompare(String(b.title || '')) || String(a.id).localeCompare(String(b.id)))
        const focusFirstInLevel = (level) => {
          if (typeof requestAnimationFrame !== 'function') return
          requestAnimationFrame(() => {
            const pane = document.querySelector(`[data-kwr-flyout-level="${level}"]`)
            const first = pane && pane.querySelector('[role="menuitemradio"]:not(:disabled), [role="menuitem"]:not(:disabled)')
            if (first && typeof first.focus === 'function') first.focus()
          })
        }
        const handlePanelKey = (event, levelIndex) => {
          const pane = event.currentTarget
          const items = [...pane.querySelectorAll('[role="menuitemradio"]:not(:disabled), [role="menuitem"]:not(:disabled)')]
          if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation()
            if (levelIndex > 0) {
              const current = menuRef.current
              if (current?.picker) setMenuState({ ...current, picker: { ...current.picker, chain: current.picker.chain.slice(0, levelIndex) } })
              focusFirstInLevel(Math.max(0, levelIndex - 1))
            } else {
              const current = menuRef.current
              if (current?.picker) setMenuState({ ...current, picker: null })
            }
            return
          }
          if (items.length === 0) return
          const active = document.activeElement
          const index = items.indexOf(active)
          if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1 + items.length) % items.length].focus() }
          else if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length].focus() }
          else if (event.key === 'Home') { event.preventDefault(); items[0].focus() }
          else if (event.key === 'End') { event.preventDefault(); items[items.length - 1].focus() }
          else if (event.key === 'ArrowLeft' && levelIndex > 0) {
            event.preventDefault()
            const current = menuRef.current
            if (current?.picker) setMenuState({ ...current, picker: { ...current.picker, chain: current.picker.chain.slice(0, levelIndex) } })
            focusFirstInLevel(Math.max(0, levelIndex - 1))
          }
        }
        return h('div', {
          key: 'group-flyout-root', className: 'kwr-sb-flyout-root',
          onMouseEnter: cancelPickerClose,
          onMouseLeave: () => { if (menuRef.current?.picker && !menuRef.current.picker.pinned) schedulePickerClose(280) },
        }, menu.picker.chain.map((levelNode, levelIndex) => {
          const rows = childrenOf(levelNode.parentId ?? null)
          const pickerInput = inlineGroup && inlineGroup.scope === 'picker' && inlineGroup.assignWorkspaceId === workspace.workspaceId
            && inlineGroup.parentId === (levelNode.parentId ?? null) ? inlineGroup : null
          const content = []
          if (levelIndex === 0) {
            content.push(h('button', {
              key: 'root-none', type: 'button', role: 'menuitemradio', 'aria-checked': currentGroup ? 'false' : 'true',
              className: 'kwr-sb-mi', disabled,
              onClick: () => assignWorkspace(workspace, null),
            }, [
              h('span', { key: 'dot', className: 'kwr-sb-gp-dot', style: { background: 'var(--dsw-alias-label-secondary,#81858c)' }, 'aria-hidden': true }),
              h('span', { key: 'label', className: 'kwr-sb-mi-label' }, t('group.previewRoot')),
              !currentGroup && h('span', { key: 'check', className: 'kwr-sb-mi-check', 'aria-hidden': true }, h(SvgIcon, { name: 'check', size: 13 })),
            ]))
          }
          for (const entry of rows) {
            const kids = childrenOf(entry.id)
            const hasChildren = kids.length > 0
            const row = h('div', {
              key: 'fpick:' + entry.id, role: 'none', 'data-kwr-flyout-row': entry.id,
              style: { display: 'flex', alignItems: 'center', gap: '1px' },
              onMouseEnter: (event) => {
                cancelPickerClose()
                if (hasChildren) {
                  const rect = event.currentTarget.getBoundingClientRect()
                  openPickerChild(levelIndex, entry, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, 140, false)
                } else collapsePickerTo(levelIndex)
              },
            }, [
              h('button', {
                key: 'main', type: 'button', role: 'menuitemradio', 'aria-checked': currentGroup === entry.id ? 'true' : 'false',
                className: 'kwr-sb-mi', disabled, style: { flex: 1, minWidth: 0 },
                onClick: () => assignWorkspace(workspace, entry.id),
                onKeyDown: (event) => {
                  if (event.key === 'ArrowRight' && hasChildren) {
                    event.preventDefault(); event.stopPropagation()
                    const rect = event.currentTarget.closest('[data-kwr-flyout-row]').getBoundingClientRect()
                    openPickerChild(levelIndex, entry, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, 0, true)
                  }
                },
              }, [
                h('span', { key: 'dot', className: 'kwr-sb-gp-dot', style: { background: entry.color || 'var(--dsw-alias-label-secondary,#81858c)' }, 'aria-hidden': true }),
                h('span', { key: 'label', className: 'kwr-sb-mi-label' }, cleanTitle(entry.title) || entry.id),
                hasChildren && h('span', { key: 'count', className: 'kwr-sb-gp-sub' }, String(kids.length)),
                currentGroup === entry.id && h('span', { key: 'check', className: 'kwr-sb-mi-check', 'aria-hidden': true }, h(SvgIcon, { name: 'check', size: 13 })),
              ]),
              hasChildren && h('button', {
                key: 'more', type: 'button', className: 'kwr-sb-gp-add', 'aria-label': `${cleanTitle(entry.title) || entry.id} ›`,
                'aria-haspopup': 'menu', 'aria-expanded': menu.picker.chain[levelIndex + 1]?.parentId === entry.id ? 'true' : 'false',
                onClick: (event) => {
                  event.stopPropagation()
                  const rect = event.currentTarget.closest('[data-kwr-flyout-row]').getBoundingClientRect()
                  openPickerChild(levelIndex, entry, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, 0, true)
                  focusFirstInLevel(levelIndex + 1)
                },
              }, h(SvgIcon, { name: 'chevron', size: 12 })),
            ])
            content.push(row)
          }
          content.push(h('div', { key: 'sep', className: 'kwr-sb-sep', role: 'separator' }))
          if (pickerInput) {
            content.push(h(InlineInput, {
              key: 'new-input-' + levelIndex, placeholder: levelIndex === 0 ? t('group.namePlaceholder') : t('group.childName'),
              label: levelIndex === 0 ? t('group.namePlaceholder') : t('group.childName'), busy: busy === 'group-new',
              onSubmit: (name) => createGroupFor(name, levelNode.parentId ?? null, workspace.workspaceId),
              onCancel: () => setInlineGroup(null),
            }))
          }
          content.push(h('button', {
            key: 'new-btn', type: 'button', role: 'menuitem', className: 'kwr-sb-mi', disabled,
            onClick: () => setInlineGroup({ parentId: levelNode.parentId ?? null, assignWorkspaceId: workspace.workspaceId, scope: 'picker' }),
          }, [
            h('span', { key: 'icon', className: 'kwr-sb-mi-icon', 'aria-hidden': true }, h(SvgIcon, { name: 'plus', size: 14 })),
            h('span', { key: 'label', className: 'kwr-sb-mi-label' }, levelIndex === 0 ? t('group.newRootAndAssign') : t('group.newChildAndAssign')),
          ]))
          return h(FlyoutPanel, {
            key: 'flyout-' + levelIndex + '-' + (levelNode.parentId ?? 'root'), anchor: levelNode.anchor, level: levelIndex,
            label: levelIndex === 0 ? t('sidebar.groupingFor') : (groupById.get(levelNode.parentId)?.title || t('sidebar.groupingFor')),
            onKeyDown: (event) => handlePanelKey(event, levelIndex),
          }, content)
        }))
      }

      const renderWorkspaceMenu = () => {
        if (!menu || menu.kind !== 'workspace' || !menuWorkspace) return null
        const workspace = menuWorkspace
        const title = cleanTitle(workspace.title) || pathBaseName(workspace.path) || workspace.path || String(workspace.workspaceId)
        const share = shareByWorkspace.get(workspace.workspaceId)
        const currentGroup = groupIdOf(workspace.workspaceId)
        const disabled = Boolean(busy)
        const paused = Boolean(share && share.syncEnabled === false)
        const archivedIds = new Set(Array.isArray(workspaceSnap?.archivedSessionIds) ? workspaceSnap.archivedSessionIds : [])
        const memberIds = Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []
        const allArchived = memberIds.length === 0 || memberIds.every((id) => archivedIds.has(id))
        const canArchiveAll = typeof remote === 'function' && typeof rpcCall === 'function'
        const canReveal = Boolean(desktopFilesService && typeof desktopFilesService.open === 'function' && workspace.path)
        const onMenuEscape = () => {
          const current = menuRef.current
          if (!current || current.kind !== 'workspace' || !current.picker) return false
          if (current.picker.chain.length > 1) setMenuState({ ...current, picker: { ...current.picker, chain: current.picker.chain.slice(0, -1) } })
          else setMenuState({ ...current, picker: null })
          return true
        }
        return h(PopupMenu, {
          key: 'ws-menu-main', anchor: menu.anchor, trigger: triggerRefs.current.get(menu.triggerKey), width: 250, label: `${t('sidebar.moreFor')}: ${title}`, onClose: closeMenu,
          onEscape: onMenuEscape, overlay: renderGroupPickerFlyouts(),
        }, [
          h('div', { key: 'head', className: 'kwr-sb-subhead' }, title),
          h('div', { key: 'local-path', className: 'kwr-muted', title: workspace.path || t('path.none'), style: { padding: '2px 8px 5px', wordBreak: 'break-all', fontSize: 11.5 } }, workspace.path || t('path.none')),
          h(MenuItem, { key: 'copy-path', icon: 'copy', label: t('path.copy'), disabled: !workspace.path, onClick: () => { copyWorkspacePath(workspace); closeMenu(true) } }),
          h(MenuItem, { key: 'fold-workspace', icon: 'chevron', label: t(workspaceExpanded(workspace.workspaceId) ? 'group.collapse' : 'group.expand'), disabled, onClick: () => { closeMenu(true); toggleWorkspace(workspace.workspaceId, workspaceExpanded(workspace.workspaceId)) } }),
          h(MenuItem, { key: 'new', icon: 'plus', label: t('sidebar.newSession'), disabled, onClick: () => { closeMenu(true); startSession(workspace.workspaceId) } }),
          h(MenuItem, {
            key: 'parent-workspace', icon: 'folderUp', label: t('parent.addWorkspace'),
            disabled: disabled || workspaceParentPath(workspace.path) === null,
            onClick: () => addParentWorkspace(workspace),
          }),
          h(MenuItem, {
            key: 'group', icon: 'folder', label: t('sidebar.groupingFor'), disabled,
            meta: `${orderedGroups.find((entry) => entry.id === currentGroup)?.title || t('sidebar.noGroup')} ›`,
            onMouseEnter: (event) => {
              const r = event.currentTarget.getBoundingClientRect()
              openPickerRoot({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }, 140, false)
            },
            onMouseLeave: () => {
              if (pickerOpenRef.current) { clearTimeout(pickerOpenRef.current); pickerOpenRef.current = null }
              if (menuRef.current?.picker && !menuRef.current.picker.pinned) schedulePickerClose(260)
            },
            onKeyDown: (event) => {
              if (event.key === 'ArrowRight') {
                event.preventDefault(); event.stopPropagation()
                const r = event.currentTarget.getBoundingClientRect()
                openPickerRoot({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }, 0, true)
              }
            },
            onClick: (event) => {
              const r = event.currentTarget.getBoundingClientRect()
              openPickerRoot({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }, 0, true)
            },
          }),
          h(MenuItem, {
            key: 'reveal-workspace', icon: 'folder', label: t('sidebar.revealWorkspace'),
            disabled: !canReveal, onClick: () => openWorkspaceFolder(workspace),
          }),
          h(MenuItem, {
            key: 'archive-all-sessions', icon: 'archive', label: t('sidebar.archiveAllSessions'),
            disabled: disabled || !canArchiveAll || allArchived, onClick: () => archiveAllWorkspaceSessions(workspace),
          }),
          h(MenuItem, { key: 'rename', icon: 'edit', label: t('sidebar.renameWorkspace'), disabled, onClick: () => renameWorkspace(workspace, title) }),
          h('div', { key: 'sep1', className: 'kwr-sb-sep', role: 'separator' }),
          share
            ? h(MenuItem, {
              key: 'sync', icon: 'sync', label: busy === 'sync:' + workspace.workspaceId ? t('sidebar.syncing') : t('sidebar.syncNow'),
              meta: paused ? t('sidebar.syncPaused') : undefined, metaTitle: paused ? t('sidebar.syncMustResume') : undefined,
              disabled: disabled || paused, onClick: () => syncWorkspace(workspace, share),
            })
            : h(MenuItem, { key: 'register', icon: 'sync', label: t('sidebar.registerShare'), disabled, onClick: () => registerShare(workspace, title) }),
          share && h(MenuItem, {
            key: 'toggle-share', icon: paused ? 'sync' : 'pause',
            label: paused ? t('sidebar.resumeSync') : t('sidebar.pauseSync'), disabled,
            onClick: () => toggleShare(share, workspace.workspaceId),
          }),
          h('div', { key: 'sep2', className: 'kwr-sb-sep', role: 'separator' }),
          h(MenuItem, {
            key: 'delete', icon: 'trash', label: t('sidebar.deleteWorkspace'), danger: true,
            meta: share ? t('sidebar.deleteBlocked') : undefined, metaTitle: share ? t('sidebar.deleteBlocked') : undefined,
            disabled: disabled || Boolean(share), onClick: () => deleteWorkspace(workspace, title),
          }),
          h('div', { key: 'sep3', className: 'kwr-sb-sep', role: 'separator' }),
          h(MenuItem, {
            key: 'native-sidebar', icon: 'back', label: t('sidebar.useNative'),
            onClick: () => { closeMenu(false); if (typeof onUseNative === 'function') onUseNative() },
          }),
        ])
      }

      const renderGroupMenu = () => {
        if (!menu || menu.kind !== 'group') return null
        const raw = groupById.get(menu.groupId)
        if (!raw) return null
        const disabled = Boolean(busy)
        if (menu.mode === 'move') {
          const legal = flattenLogicalGroups(groups, { excludeSubtreeOf: raw.id })
          const currentParent = raw.parentId || null
          return h(PopupMenu, {
            key: 'group-move-menu', anchor: menu.anchor, trigger: triggerRefs.current.get(menu.triggerKey), width: 252, label: t('group.moveTitle'), onClose: closeMenu,
          }, [
            h(MenuItem, { key: 'back', icon: 'back', label: t('sidebar.back'), onClick: () => setMenuState({ ...menu, mode: 'main' }) }),
            h('div', { key: 'head', className: 'kwr-sb-subhead' }, t('group.moveTitle')),
            h('div', { key: 'sep', className: 'kwr-sb-sep', role: 'separator' }),
            h(MenuItem, {
              key: 'root', role: 'menuitemradio', icon: 'folder', label: t('group.moveRoot'),
              checked: currentParent === null, disabled: disabled || currentParent === null,
              onClick: () => moveExistingGroup(raw.id, null, null),
            }),
            legal.length === 0 && h('div', { key: 'none', className: 'kwr-sb-gp-sub kwr-sb-subhead' }, t('group.noParents')),
            legal.map((entry) => h(MenuItem, {
              key: entry.id, role: 'menuitemradio', label: `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.title}`,
              checked: currentParent === entry.id, disabled: disabled || currentParent === entry.id,
              onClick: () => moveExistingGroup(raw.id, entry.id, null),
            })),
          ])
        }
        const title = cleanTitle(raw.title) || raw.id
        const siblings = orderedGroups.filter((entry) => (entry.parentId || null) === (raw.parentId || null) && !isGroupEffectivelyHidden(entry.id, groupById))
        const siblingIndex = siblings.findIndex((entry) => entry.id === raw.id)
        return h(PopupMenu, {
          key: 'group-menu', anchor: menu.anchor, trigger: triggerRefs.current.get(menu.triggerKey), width: 244, label: `${t('group.actions')}: ${title}`, onClose: closeMenu,
        }, [
          h('div', { key: 'head', className: 'kwr-sb-subhead' }, title),
          h(MenuItem, {
            key: 'child', icon: 'plus', label: t('group.newChild'), disabled,
              onClick: () => {
                closeMenu(true)
                setExpandedOverride((current) => ({ ...current, [raw.id]: true }))
              setInlineGroup({ parentId: raw.id, assignWorkspaceId: null, scope: 'sidebar' })
            },
          }),
          h(MenuItem, { key: 'parent-group', icon: 'folderUp', label: t('parent.addGroup'), disabled, onClick: () => { closeMenu(true); setDialog({ kind: 'addParentGroup', group: raw }) } }),
          h(MenuItem, { key: 'up', icon: 'arrowUp', label: t('group.moveUp'), disabled: disabled || siblingIndex <= 0, onClick: () => moveGroupByOffset(raw.id, -1) }),
          h(MenuItem, { key: 'down', icon: 'arrowDown', label: t('group.moveDown'), disabled: disabled || siblingIndex < 0 || siblingIndex >= siblings.length - 1, onClick: () => moveGroupByOffset(raw.id, 1) }),
          h(MenuItem, { key: 'fold-group', icon: 'chevron', label: t(isGroupOpen(raw) ? 'group.collapse' : 'group.expand'), disabled: disabled || searching, onClick: () => { closeMenu(true); toggleGroup(raw, isGroupOpen(raw)) } }),
          h(MenuItem, { key: 'hide-group', icon: 'eyeOff', label: t('group.hideWorkspaces'), disabled, onClick: () => { closeMenu(true); toggleHiddenGroup(raw.id) } }),
          h(MenuItem, { key: 'rename', icon: 'edit', label: `${t('group.rename')}…`, disabled, onClick: () => { closeMenu(true); setDialog({ kind: 'groupRename', group: raw, initial: title }) } }),
          h(MenuItem, { key: 'move', icon: 'folder', label: t('group.moveToGroup'), disabled, onClick: () => setMenuState({ ...menu, mode: 'move' }) }),
          h('div', { key: 'sep', className: 'kwr-sb-sep', role: 'separator' }),
          h(MenuItem, { key: 'share', icon: 'sync', label: t('group.registerShare'), disabled, onClick: () => { closeMenu(true); registerGroupShare(raw) } }),
          h('div', { key: 'sep2', className: 'kwr-sb-sep', role: 'separator' }),
          h(MenuItem, { key: 'delete', icon: 'trash', label: t('group.delete'), danger: true, disabled, onClick: () => { closeMenu(true); setDialog({ kind: 'groupDelete', group: raw }) } }),
        ])
      }

      const renderViewMenu = () => {
        if (!menu || menu.kind !== 'view') return null
        const choose = (patch) => { closeMenu(true); updateSidebarView(patch) }
        return h(PopupMenu, {
          key: 'view-menu', anchor: menu.anchor, trigger: triggerRefs.current.get(menu.triggerKey), width: 324, label: t('viewOptions.label'), onClose: closeMenu,
        }, [
          h('div', { key: 'group-label', className: 'kwr-sb-subhead' }, t('viewOptions.groupBy')),
          h(MenuItem, {
            key: 'group-workspace', icon: 'folder', role: 'menuitemradio', label: t('viewOptions.groupWorkspace'),
            checked: !sidebarView.kyokiEnabled && sidebarView.groupBy === 'workspace',
            disabled: Boolean(busy), onClick: () => choose({ kyokiEnabled: false, groupBy: 'workspace' }),
          }),
          h(MenuItem, {
            key: 'group-tree', icon: 'folderUp', role: 'menuitemradio', label: t('viewOptions.groupWorkspaceTree'),
            checked: !sidebarView.kyokiEnabled && sidebarView.groupBy === 'workspace-tree',
            disabled: Boolean(busy), onClick: () => choose({ kyokiEnabled: false, groupBy: 'workspace-tree' }),
          }),
          h(MenuItem, {
            key: 'group-flat', icon: 'branch', role: 'menuitemradio', label: t('viewOptions.groupFlat'),
            checked: !sidebarView.kyokiEnabled && sidebarView.groupBy === 'flat',
            disabled: Boolean(busy), onClick: () => choose({ kyokiEnabled: false, groupBy: 'flat' }),
          }),
          h('div', { key: 'sep-order', className: 'kwr-sb-sep', role: 'separator' }),
          h('div', { key: 'order-label', className: 'kwr-sb-subhead' }, t('viewOptions.orderBy')),
          h(MenuItem, {
            key: 'order-manual', icon: 'edit', role: 'menuitemradio', label: t('viewOptions.orderManual'),
            checked: sidebarView.orderBy === 'manual', disabled: Boolean(busy), onClick: () => choose({ orderBy: 'manual' }),
          }),
          h(MenuItem, {
            key: 'order-updated', icon: 'sync', role: 'menuitemradio', label: t('viewOptions.orderUpdated'),
            checked: sidebarView.orderBy === 'updated', disabled: Boolean(busy), onClick: () => choose({ orderBy: 'updated' }),
          }),
          h('div', { key: 'sep-archive', className: 'kwr-sb-sep', role: 'separator' }),
          h('div', { key: 'filter-label', className: 'kwr-sb-subhead' }, t('viewOptions.filterBy')),
          h(MenuItem, {
            key: 'archive-default', icon: 'archive', role: 'menuitemradio', label: t('viewOptions.hideArchived'),
            checked: sidebarView.archivedFilter === 'default', disabled: Boolean(busy), onClick: () => choose({ archivedFilter: 'default' }),
          }),
          h(MenuItem, {
            key: 'archive-show', icon: 'archive', role: 'menuitemradio', label: t('viewOptions.showArchived'),
            checked: sidebarView.archivedFilter === 'show', disabled: Boolean(busy), onClick: () => choose({ archivedFilter: 'show' }),
          }),
          h(MenuItem, {
            key: 'archive-only', icon: 'archive', role: 'menuitemradio', label: t('viewOptions.onlyArchived'),
            checked: sidebarView.archivedFilter === 'only', disabled: Boolean(busy), onClick: () => choose({ archivedFilter: 'only' }),
          }),
          h('div', { key: 'sep-kyoki', className: 'kwr-sb-sep', role: 'separator' }),
          h(MenuItem, {
            key: 'kyoki-toggle', icon: 'folder', role: 'menuitemcheckbox', label: t('viewOptions.kyoki'),
            checked: sidebarView.kyokiEnabled, disabled: Boolean(busy), onClick: () => choose({ kyokiEnabled: !sidebarView.kyokiEnabled }),
          }),
        ])
      }

      const renderMoreMenu = () => {
        if (!menu || menu.kind !== 'more') return null
        return h(PopupMenu, {
          key: 'more-menu', anchor: menu.anchor, trigger: triggerRefs.current.get(menu.triggerKey), width: 232, label: t('sidebar.more'), onClose: closeMenu,
        }, [
          h(MenuItem, {
            key: 'native', icon: 'back', label: t('sidebar.useNative'),
            onClick: () => { closeMenu(false); if (typeof onUseNative === 'function') onUseNative() },
          }),
        ])
      }

      const renderDialog = () => {
        if (!dialog) return null
        const close = () => { if (!busy) setDialog(null) }
        if (dialog.kind === 'sessionRename') {
          const row = dialog.row
          return h(TextPromptDialog, {
            key: 'rename-session', title: t('sessionMenu.renameTitle'), inputLabel: t('sessionMenu.nameLabel'),
            initial: dialog.initial, confirmLabel: t('common.save'), busy: busy === 'session:' + row.id + ':rename',
            onSubmit: (name) => commitSessionRename(row, name), onClose: close,
          })
        }
        if (dialog.kind === 'groupRename') {
          const group = dialog.group
          return h(TextPromptDialog, {
            key: 'rename-group-' + group.id, title: `${t('group.rename')} · ${group.title}`, inputLabel: t('group.namePlaceholder'),
            initial: dialog.initial, confirmLabel: t('common.save'), busy: busy === 'group-rename:' + group.id,
            onSubmit: async (name) => { if (await renameExistingGroup(group.id, name)) setDialog(null) }, onClose: close,
          })
        }
        if (dialog.kind === 'addParentGroup') {
          const group = dialog.group
          return h(TextPromptDialog, {
            key: 'parent-group-' + group.id, title: `${t('parent.newGroupTitle')} · ${group.title}`, inputLabel: t('parent.groupName'),
            initial: '', confirmLabel: t('dialog.confirm'), busy: busy === 'parent-group:' + group.id,
            onSubmit: async (name) => { if (await addParentGroupFor(group, name)) setDialog(null) }, onClose: close,
          })
        }
        if (dialog.kind === 'archiveConfirm') {
          const row = dialog.row
          return h(ModalDialog, { key: 'archive-confirm', title: t('sessionMenu.archiveTitle'), onClose: close }, [
            h('h4', { key: 'title' }, t('sessionMenu.archiveTitle')),
            h('p', { key: 'text' }, `${row.label}\n\n${t('sessionMenu.archiveRunning')}`),
            h('div', { key: 'actions', className: 'kwr-sb-modal-actions' }, [
              h('button', { key: 'cancel', type: 'button', className: 'kwr-btn', disabled: Boolean(busy), onClick: close }, t('common.cancel')),
              h('button', { key: 'ok', type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: Boolean(busy), onClick: () => confirmRunningArchive(row) }, t('sessionMenu.archiveConfirm')),
            ]),
          ])
        }
        if (dialog.kind === 'groupDelete') {
          const group = dialog.group
          return h(ModalDialog, { key: 'delete-group', title: `${t('group.delete')} · ${group.title}`, onClose: close }, [
            h('h4', { key: 'title' }, `${t('group.delete')} · ${group.title}`),
            h('p', { key: 'text' }, t('group.deleteDetail')),
            h('div', { key: 'actions', className: 'kwr-sb-modal-actions' }, [
              h('button', { key: 'cancel', type: 'button', className: 'kwr-btn', disabled: Boolean(busy), onClick: close }, t('common.cancel')),
              h('button', {
                key: 'ok', type: 'button', className: 'kwr-btn kwr-btn--danger', disabled: Boolean(busy),
                onClick: async () => { if (await deleteExistingGroup(group)) setDialog(null) },
              }, t('group.delete')),
            ]),
          ])
        }
        return null
      }

      const rows = []
      const onlyArchived = sidebarView.archivedFilter === 'only'
      const hasVisibleRows = (node) => {
        if (!onlyArchived) return true
        if (node.type === 'session') return true
        if (node.type === 'workspace') return node.sessions.length > 0 || (node.children || []).some(hasVisibleRows)
        if (node.type === 'group') return (node.children || []).some(hasVisibleRows)
        return true
      }
      if (built.mode === 'flat') {
        for (const row of filtered.allSessions || []) rows.push(renderSession(row, 0))
      } else if (built.mode === 'kyoki') {
        for (const group of filtered.groups) if (hasVisibleRows(group)) rows.push(renderGroup(group, 0))
        const ungroupedVisible = filtered.ungrouped.filter(hasVisibleRows)
        if (ungroupedVisible.length > 0) {
          rows.push(renderBucket('bucket:ungrouped', t('sidebar.noGroup'), ungroupedVisible.length,
            ungroupedVisible.map((workspace) => renderWorkspace(workspace, 1)), 0))
        }
        if (filtered.unassigned.length > 0) {
          rows.push(renderBucket('bucket:unassigned', t('sidebar.unassigned'), filtered.unassigned.length,
            filtered.unassigned.map((row) => renderSession(row, 1)), 0))
        }
      } else {
        const top = filtered.ungrouped.filter(hasVisibleRows)
        for (const workspace of top) rows.push(renderWorkspace(workspace, 0))
        if (filtered.unassigned.length > 0) {
          rows.push(renderBucket('bucket:unassigned', t('sidebar.unassigned'), filtered.unassigned.length,
            filtered.unassigned.map((row) => renderSession(row, 1)), 0))
        }
      }
      if (drag && drag.active) {
        const rootActive = drag.drop && ((drag.drop.type === 'moveGroup' && drag.drop.parentId === null) || (drag.drop.type === 'assign' && drag.drop.groupId === null))
        rows.push(h('div', {
          key: 'drag-root-zone', className: 'kwr-sb-dropzone', 'data-kwr-dropzone': 'root',
          'data-drop': rootActive ? 'into' : undefined,
        }, drag.kind === 'group' ? t('drag.rootZone') : t('drag.ungroupZone')))
      }

      const workspaceLoading = !workspaceSnap || workspaceSnap.phase === 'pending'
      let listArea
      if (workspaceLoading) {
        listArea = h('div', { key: 'loading', className: 'kwr-sb-state' }, t('sidebar.loading'))
      } else if (rows.length === 0) {
        listArea = h('div', { key: 'empty', className: 'kwr-sb-state' }, searching ? t('sidebar.noMatches') : t('sidebar.noWorkspaces'))
      } else {
        listArea = h('div', {
          key: 'list', ref: props.wide === false ? undefined : props.bindScrollerRef, className: 'kwr-sb-list',
          role: 'tree', 'aria-label': t('sidebar.title'),
        }, rows)
      }

      const toolbar = h('div', { key: 'toolbar', className: 'kwr-sb-toolbar' }, searchOpen ? [
        h('input', {
          key: 'search', ref: searchRef, className: 'kwr-sb-search', type: 'search', value: query,
          placeholder: t('sidebar.searchPlaceholder'), 'aria-label': t('sidebar.searchPlaceholder'),
          onChange: (event) => setQuery(event.target.value),
          onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); setSearchOpen(false); setQuery('') } },
        }),
        h('button', {
          key: 'close', type: 'button', className: 'kwr-sb-iconbtn', title: t('sidebar.closeSearch'), 'aria-label': t('sidebar.closeSearch'),
          onClick: () => { setSearchOpen(false); setQuery('') },
        }, h(SvgIcon, { name: 'close', size: 14 })),
      ] : [
        h('span', { key: 'title', className: 'kwr-sb-heading' }, t('sidebar.title')),
        h('button', {
          key: 'search', type: 'button', className: 'kwr-sb-iconbtn', title: t('sidebar.search'), 'aria-label': t('sidebar.search'),
          'aria-expanded': 'false', onClick: () => setSearchOpen(true),
        }, h(SvgIcon, { name: 'search', size: 14 })),
        h('button', {
          key: 'view-options', type: 'button', className: 'kwr-sb-iconbtn', title: t('viewOptions.label'),
          'aria-label': t('viewOptions.label'), 'aria-haspopup': 'menu', 'aria-expanded': menu && menu.kind === 'view' ? 'true' : 'false',
          disabled: Boolean(busy),
          ref: (element) => { if (element) triggerRefs.current.set('view:toolbar', element); else triggerRefs.current.delete('view:toolbar') },
          onMouseDown: (event) => event.stopPropagation(), onClick: openViewOptionsMenu,
        }, h(SvgIcon, { name: 'sliders', size: 15 })),
        h('button', {
          key: 'add', type: 'button', className: 'kwr-sb-iconbtn', title: t('sidebar.addWorkspace'), 'aria-label': t('sidebar.addWorkspace'),
          disabled: busy === 'add-workspace', onClick: addWorkspace,
        }, h(SvgIcon, { name: 'plus', size: 15 })),
        h('button', {
          key: 'more', type: 'button', className: 'kwr-sb-iconbtn', title: t('sidebar.more'), 'aria-label': t('sidebar.more'),
          'aria-haspopup': 'menu', 'aria-expanded': menu && menu.kind === 'more' ? 'true' : 'false',
          ref: (element) => { if (element) triggerRefs.current.set('more:toolbar', element); else triggerRefs.current.delete('more:toolbar') },
          onMouseDown: (event) => event.stopPropagation(), onClick: openMoreMenu,
        }, h(SvgIcon, { name: 'more', size: 15 })),
      ])

      return h('div', { className: 'kwr-sb-root', 'data-kwr-sidebar': 'relay', ref: rootRef }, [
        h(SidebarStyles, { key: 'styles' }),
        toolbar,
        notice && h('div', {
          key: 'notice', className: 'kwr-sb-state kwr-sb-state--' + notice.tone, role: notice.tone === 'error' ? 'alert' : 'status',
        }, h('div', { className: 'kwr-sb-state-row' }, [
          h('span', { key: 'text' }, notice.text),
          h('button', { key: 'dismiss', type: 'button', className: 'kwr-sb-link', onClick: () => setNotice(null) }, t('common.dismiss')),
        ])),
        relay.error && h('div', {
          key: 'relay-error', className: 'kwr-sb-state kwr-sb-state--error', role: 'status',
        }, h('div', { className: 'kwr-sb-state-row' }, [
          h('span', { key: 'text' }, relay.tree ? t('sidebar.groupStale') : t('sidebar.groupUnavailable')),
          h('button', { key: 'retry', type: 'button', className: 'kwr-sb-link', onClick: () => relayStore.refresh() }, t('sidebar.retry')),
        ])),
        !relay.tree && relay.loading && !relay.error && h('div', { key: 'groups-loading', className: 'kwr-sb-state' }, t('sidebar.loadingGroups')),
        listArea,
        renderSessionMenu(),
        renderWorkspaceMenu(),
        renderGroupMenu(),
        renderViewMenu(),
        renderMoreMenu(),
        renderDialog(),
        drag && drag.active && h('div', {
          key: 'drag-ghost', className: 'kwr-sb-ghost', 'aria-hidden': true,
          style: { left: `${drag.x + 12}px`, top: `${drag.y + 14}px` },
        }, drag.label),
        h('div', { key: 'drag-live', className: 'kwr-sr-only', 'aria-live': 'polite' },
          drag && drag.active
            ? `${t(drag.kind === 'workspace' ? 'drag.pickupWorkspace' : 'drag.pickupGroup', { name: drag.label })}${drag.drop ? ' — ' + t('drag.dropGroup', { name: drag.drop.groupId || t('drag.ungrouped') }) : ''}`
            : ''),
      ])
    }

    // ------------------------------------------------------------ tree model
    function useTreeModel(data, dirsCache) {
      return useMemo(() => {
        const groups = data.tree?.groups ?? []
        const workspaces = data.tree?.workspaces ?? []
        const shares = data.tree?.shares ?? []
        const peers = data.tree?.peers ?? []
        const shareById = new Map(shares.map((share) => [share.shareId, share]))

        const wsChildren = (items) => items.map((workspace) => {
          const share = workspace.shareId ? shareById.get(workspace.shareId) : null
          return {
            key: 'ws:' + workspace.id,
            kind: 'workspace',
            label: workspace.title || workspace.path,
            workspace,
            share,
            children: share ? [{ type: 'dirs', shareId: share.shareId, dir: '' }] : [],
          }
        })

        const childrenOf = new Map()
        for (const group of groups) {
          const parent = group.parentId && groups.some((entry) => entry.id === group.parentId) ? group.parentId : null
          if (!childrenOf.has(parent)) childrenOf.set(parent, [])
          childrenOf.get(parent).push(group)
        }
        const makeGroupNode = (group) => {
          const items = workspaces.filter((workspace) => workspace.group === group.id)
          const subGroups = (childrenOf.get(group.id) ?? []).map(makeGroupNode)
          return {
            key: 'grp:' + group.id,
            kind: 'group',
            label: group.title || group.id,
            group,
            tooltip: group.color || undefined,
            empty: items.length === 0 && subGroups.length === 0,
            children: [...wsChildren(items), ...subGroups],
          }
        }
        const sections = (childrenOf.get(null) ?? []).map(makeGroupNode)
        const grouped = new Set(groups.map((group) => group.id))
        const rest = workspaces.filter((workspace) => !workspace.group || !grouped.has(workspace.group))
        if (rest.length > 0) {
          sections.push({
            key: 'grp:__ungrouped__',
            kind: 'group',
            label: t('group.ungrouped'),
            group: { id: '', color: null },
            children: wsChildren(rest),
          })
        }
        const manual = shares.filter((share) => !share.workspaceId)
        if (manual.length > 0) {
          sections.push({
            key: 'grp:__manual__',
            kind: 'group',
            label: t('tree.manualShares'),
            group: { id: '', color: null },
            children: manual.map((share) => ({
              key: 'share:' + share.shareId,
              kind: 'share',
              label: share.title,
              share,
              children: [{ type: 'dirs', shareId: share.shareId, dir: '' }],
            })),
          })
        }

        const roots = [
          { key: 'root:workspaces', kind: 'root', label: t('tree.workspaces'), children: sections },
          {
            key: 'root:peers',
            kind: 'root',
            label: t('tree.peers'),
            children: peers.map((peer) => ({
              key: 'peer:' + peer.peerId,
              kind: 'peer',
              label: peer.label || peer.peerId,
              peer,
              children: [],
            })),
          },
        ]
        return roots
      }, [data.tree, dirsCache])
    }

    // Flatten visible nodes for roving tabindex and keyboard navigation.
    function flattenVisible(roots, expanded, dirsCache) {
      const out = []
      const walk = (nodes, depth, parentKey) => {
        for (const node of nodes) {
          const isOpen = expanded.has(node.key)
          out.push({ node, depth, parentKey, expandable: node.children.length > 0 || node.kind === 'root', expanded: isOpen })
          if (!isOpen) continue
          for (const child of node.children) {
            if (child.type === 'dirs') {
              const dirs = dirsCache[child.shareId + '::' + child.dir]
              if (dirs && dirs.ok && Array.isArray(dirs.dirs)) {
                walk(dirs.dirs.map((entry) => ({
                  key: 'dir:' + child.shareId + ':' + entry.rel,
                  kind: 'dir',
                  label: entry.name,
                  shareId: child.shareId,
                  rel: entry.rel,
                  mode: entry.mode,
                  ruleSource: entry.ruleSource,
                  children: [{ type: 'dirs', shareId: child.shareId, dir: entry.rel }],
                })), depth + 1, node.key)
              }
            }
          }
          if (isOpen) walk(node.children.filter((child) => !child.type), depth + 1, node.key)
        }
      }
      walk(roots, 0, null)
      return out
    }

    // ------------------------------------------------------------ components
    function ConflictRow({ conflict, busy, onResolve }) {
      return h('div', { className: 'kwr-banner', key: conflict.shareId + conflict.rel },
        h('div', { className: 'kwr-detail-row' },
          h('strong', null, conflict.rel),
          h('span', { className: 'kwr-muted' },
            `${t('conflicts.localSide')} ${formatSize(conflict.local?.size)} · ${t('conflicts.remoteSide')} ${formatSize(conflict.remote?.size)}`)),
        h('div', { className: 'kwr-detail-row' },
          h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy, onClick: () => onResolve(conflict, 'keep-both') }, t('conflicts.both')),
          h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => onResolve(conflict, 'local') }, t('conflicts.local')),
          h('button', { type: 'button', className: 'kwr-btn kwr-btn--danger', disabled: busy, onClick: () => onResolve(conflict, 'remote') }, t('conflicts.remote'))))
    }

    function SessionScopeEditor({ share, nativeWorkspace, sessionsService, busy, run }) {
      const sessionSnap = useObservable(sessionsService && sessionsService.list)
      const [mode, setMode] = useState(share.sessionSyncMode || 'files')
      const [selected, setSelected] = useState(() => new Set(share.sessionSyncIds || []))
      const [status, setStatus] = useState(null)
      useEffect(() => {
        setMode(share.sessionSyncMode || 'files')
        setSelected(new Set(share.sessionSyncIds || []))
      }, [share.shareId, share.sessionSyncMode, JSON.stringify(share.sessionSyncIds || [])])
      useEffect(() => {
        let alive = true
        remote('sessionSyncStatus').then((value) => { if (alive) setStatus(value) }).catch(() => {})
        return () => { alive = false }
      }, [share.shareId, busy])
      if (!share.workspaceId || !nativeWorkspace) {
        return h('div', { className: 'kwr-detail-row' },
          h('span', { className: 'kwr-muted' }, `${t('scope.title')}: ${t('scope.unavailable')}`))
      }
      const byId = sessionSnap && sessionSnap.byId ? sessionSnap.byId : {}
      const ids = Array.isArray(nativeWorkspace.sessionIds) ? nativeWorkspace.sessionIds : []
      const save = (patch) => run(() => remote('saveShare', { share: { shareId: share.shareId, ...patch } }), t('common.saved'))
      return h('div', { className: 'kwr-banner', style: { marginTop: 8 } }, [
        h('div', { key: 'title', className: 'kwr-detail-row' }, h('strong', null, t('scope.title')), h('span', { className: 'kwr-muted' }, t('scope.note'))),
        h('div', { key: 'modes', className: 'kwr-detail-row', role: 'radiogroup', 'aria-label': t('scope.title') }, [
          ['files', 'scope.files'], ['all', 'scope.all'], ['selected', 'scope.selected'],
        ].map(([value, label]) => h('label', { key: value, className: 'kwr-detail-row', style: { gap: 4 } }, [
          h('input', {
            key: 'input', type: 'radio', name: 'session-scope-' + share.shareId, checked: mode === value, disabled: busy,
            onChange: () => {
              save({ sessionSyncMode: value, ...(value === 'selected' ? { sessionSyncIds: [...selected] } : {}) }).then((ok) => { if (ok) setMode(value) })
            },
          }),
          h('span', { key: 'label' }, t(label)),
        ]))),
        mode === 'selected' && h('div', { key: 'list', className: 'kwr-detail-row', style: { flexDirection: 'column', alignItems: 'stretch', gap: 4 } }, [
          ...(ids.length === 0 ? [h('span', { key: 'empty', className: 'kwr-muted' }, t('scope.noSessions'))] : ids.map((id) => {
            const summary = byId[id]
            return h('label', { key: id, className: 'kwr-detail-row', style: { gap: 4 } }, [
              h('input', {
                key: 'cb', type: 'checkbox', checked: selected.has(id), disabled: busy,
                onChange: () => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next }),
              }),
              h('span', { key: 'title', title: id }, sessionTitleOf(summary, id, t('sidebar.newSession'))),
              summary && summary.running && h('span', { key: 'live', className: 'kwr-chip kwr-chip--warn' }, t('scope.live')),
            ])
          })),
          h('div', { key: 'actions', className: 'kwr-detail-row' }, h('button', {
            type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy,
            onClick: () => save({ sessionSyncMode: 'selected', sessionSyncIds: [...selected] }),
          }, t('scope.saveSelected'))),
        ]),
        status && h('div', { key: 'status', className: 'kwr-muted' },
          `${t('scope.status')}: ${status.keys?.length ?? 0} · ${t('sessions.branches')} ${status.diverged ?? 0} · ${t('share.failed')} ${status.errors ?? 0}`),
      ])
    }

    function MappingRow({ mapping, busy, onMap, onDismiss }) {
      const [path, setPath] = useState('')
      return h('div', { className: 'kwr-banner', key: mapping.shareId },
        h('div', { className: 'kwr-detail-row' },
          h('strong', null, mapping.title || mapping.shareId),
          h('span', { className: 'kwr-muted' }, `${t('mappings.from')} ${mapping.fromDevice || mapping.fromPeerId || '—'}`)),
        h('div', { className: 'kwr-detail-row' },
          h('input', { className: 'kwr-input', value: path, placeholder: t('mappings.placeholder'), 'aria-label': t('mappings.placeholder'), onChange: (event) => setPath(event.target.value) }),
          h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy || path.trim() === '', onClick: () => onMap(mapping, path.trim()) }, t('mappings.map')),
          h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => onDismiss(mapping) }, t('mappings.dismiss'))))
    }

    function TreeNodeRow({ item, activeKey, selected, onActivate, onToggle, onSelect, renderActions }) {
      const { node, depth, expandable, expanded } = item
      const isActive = activeKey === node.key
      const isSelected = selected && selected.key === node.key
      return h('div', {
        className: 'kwr-node' + (isSelected ? ' is-selected' : '') + (node.kind === 'root' ? ' kwr-node--root' : ''),
        role: 'treeitem',
        'aria-expanded': expandable ? expanded : undefined,
        'aria-level': depth + 1,
        'aria-selected': isSelected ? 'true' : 'false',
        tabIndex: isActive ? 0 : -1,
        'data-key': node.key,
        style: { paddingLeft: 6 + depth * 14 },
        onClick: () => { onActivate(node.key); onSelect(item) },
        onFocus: () => onActivate(node.key),
      },
        h('span', {
          className: 'kwr-chev' + (expanded ? ' is-open' : ''),
          'aria-hidden': true,
          onClick: (event) => { event.stopPropagation(); if (expandable) onToggle(node.key) },
        }, expandable ? '▸' : ''),
        renderActions.leading(item),
        h('span', { className: 'kwr-node-title' + (node.kind === 'group' || node.kind === 'root' ? ' kwr-node-title--group' : ''), title: node.tooltip || node.label }, node.label),
        renderActions.trailing(item))
    }

    // ------------------------------------------------------------- Pairing
    function PairingGuide({ listening: listeningProp, account: accountProp, sameAccountRequired: requiredProp, device, busy, onClose, onOpenCode, onClaim, onSaveSettings, onReload, onStatus, onFingerprint, notify }) {
      const [mode, setMode] = useState('choose') // choose | host | join
      const [window_, setWindow] = useState(null)
      const [now, setNow] = useState(Date.now())
      const [url, setUrl] = useState('')
      const [code, setCode] = useState('')
      const [fingerprint, setFingerprint] = useState('')
      const [inlineError, setInlineError] = useState(null)
      const [copied, setCopied] = useState(false)
      const [claiming, setClaiming] = useState(false)
      const [starting, setStarting] = useState(false)
      const [account, setAccount] = useState(accountProp || null)
      const [verify, setVerify] = useState(Boolean(requiredProp))
      const [enabling, setEnabling] = useState(false)
      const [snapshot, setSnapshot] = useState(null)
      const [copiedField, setCopiedField] = useState(null)
      const [fingerprintBusy, setFingerprintBusy] = useState(false)
      const [fingerprintError, setFingerprintError] = useState(null)
      const [joinFingerprint, setJoinFingerprint] = useState('')
      const requestSeq = useRef(0)

      useEffect(() => { setAccount(accountProp || null) }, [accountProp])
      useEffect(() => { setVerify(Boolean(requiredProp)) }, [requiredProp])
      const refreshStatus = () => {
        const ticket = ++requestSeq.current
        return Promise.resolve(onStatus ? onStatus() : null).then((value) => {
          if (ticket !== requestSeq.current) return value
          if (value && value.ok !== false) { setSnapshot(value); setAccount(value.account || null); setVerify(Boolean(value.verification?.requested)) }
          return value
        }).catch(() => null)
      }
      useEffect(() => { refreshStatus() }, [])
      useEffect(() => {
        if (!window_) return undefined
        const tick = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(tick)
      }, [window_])
      useEffect(() => {
        const value = code.trim()
        setJoinFingerprint('')
        if (mode !== 'join' || value === '') { setJoinFingerprint(''); return undefined }
        let alive = true
        Promise.resolve(onFingerprint?.({ code: value, preview: true })).then((result) => {
          if (alive) setJoinFingerprint(result && result.ok ? result.accountFingerprint || '' : '')
        }).catch(() => { if (alive) setJoinFingerprint('') })
        return () => { alive = false }
      }, [mode, code])

      const remaining = window_ ? Math.max(0, Math.ceil((window_.expiresAt - now) / 1000)) : 0
      const listening = snapshot?.listen || listeningProp
      const listeningNow = Boolean(listening && listening.listening)
      const verification = snapshot?.verification || { requested: Boolean(requiredProp), required: Boolean(requiredProp) && account?.status === 'ready', fingerprintAvailable: account?.status === 'ready', reason: null }
      const blocked = Boolean(verification.requested && !verification.required)

      const fingerprintFor = (value, preview) => {
        setFingerprintBusy(true); setFingerprintError(null)
        return Promise.resolve(onFingerprint({ code: value, preview })).then((result) => {
          if (result && result.ok && result.accountFingerprint) { setWindow((current) => current && current.code === value ? { ...current, accountFingerprint: result.accountFingerprint } : current); return result.accountFingerprint }
          setFingerprintError((result && (result.reason || result.error)) || t('pair.fingerprintUnavailable'))
          return null
        }).catch(() => { setFingerprintError(t('pair.fingerprintUnavailable')); return null }).finally(() => setFingerprintBusy(false))
      }

      const generate = () => {
        setInlineError(null)
        setFingerprintError(null)
        setStarting(true)
        return Promise.resolve(onOpenCode()).then((value) => {
          if (value && value.ok === false) {
            setInlineError(value.error || t('error.generic'))
            return
          }
          if (value) {
            setWindow(value)
            if (value.account) setAccount(value.account)
            if (!value.accountFingerprint && value.code) {
              Promise.resolve(onFingerprint({ code: value.code, preview: false })).then((result) => {
                if (result && result.ok && result.accountFingerprint) setWindow((current) => current && current.code === value.code ? { ...current, accountFingerprint: result.accountFingerprint } : current)
                else if (result && (result.reason || result.error)) setFingerprintError(result.reason || result.error)
              }).catch(() => {})
            }
          }
        }).catch((error) => setInlineError(describeError(error))).finally(() => setStarting(false))
      }

      // Device-level pairing: entering the host card shows a code immediately,
      // with no share or workspace to choose. If the LAN listener is off, the
      // guide offers to turn it on instead of showing a code nobody can reach.
      useEffect(() => {
        if (mode === 'host' && listeningNow && !window_ && !starting && !blocked) generate()
      }, [mode, listeningNow, blocked, verification.requested, verification.required])

      const enableListening = () => {
        setInlineError(null)
        setEnabling(true)
        return Promise.resolve(onSaveSettings({ listenEnabled: true })).then((value) => {
          if (value && value.ok === false) {
            setInlineError(value.error || t('error.generic'))
            return
          }
          return refreshStatus().then(() => onReload?.())
        }).catch((error) => setInlineError(describeError(error))).finally(() => setEnabling(false))
      }

      const toggleVerify = (next) => {
        setInlineError(null)
        return Promise.resolve(onSaveSettings({ verifySameAccount: next })).then((value) => {
          if (value && value.ok === false) {
            setInlineError(value.error || t('error.generic'))
            return
          }
          if (value?.account) setAccount(value.account)
          setWindow(null)
          return refreshStatus().then(() => onReload?.())
        }).catch((error) => {
          setInlineError(describeError(error))
          setWindow(null)
        })
      }

      const disableAndGenerate = () => {
        setInlineError(null); setStarting(true)
        return Promise.resolve(onSaveSettings({ verifySameAccount: false })).then((value) => {
          if (value && value.ok === false) { setInlineError(value.error || t('error.generic')); return null }
          return refreshStatus().then(() => { onReload?.(); return generate() })
        }).catch((error) => setInlineError(describeError(error))).finally(() => setStarting(false))
      }

      const copyText = (value, field) => {
        try {
          Promise.resolve(navigator.clipboard.writeText(value)).then(() => { setCopiedField(field); setTimeout(() => setCopiedField(null), 1500) }).catch(() => setCopiedField(null))
        } catch { setCopiedField(null) }
      }

      const claim = () => {
        setInlineError(null)
        if (joinFingerprint && fingerprint.trim() && fingerprint.trim() !== joinFingerprint) {
          setInlineError(t('pair.fingerprintMismatch')); return Promise.resolve(null)
        }
        setClaiming(true)
        return onClaim({ url: url.trim(), code: code.trim(), fingerprint: fingerprint.trim() || undefined })
          .then((result) => {
            if (result === false) return
            if (result && result.ok === false) {
              setInlineError(result.error || t('error.generic'))
              return
            }
            if (result && result.warning) setInlineError(result.warning)
            else notify(t('pair.success'))
            setMode('choose')
            setUrl('')
            setCode('')
            setFingerprint('')
            setJoinFingerprint('')
          })
          .catch((error) => setInlineError(describeError(error)))
          .finally(() => setClaiming(false))
      }

      const copyCode = () => {
        try {
          navigator.clipboard.writeText(window_.code).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        } catch { /* clipboard unavailable */ }
      }

      const accountLine = !account
        ? t('pair.accountSignedOut')
        : account.status === 'ready'
          ? `${t('pair.accountReady')}${account.name ? ': ' + account.name : ''}`
          : account.status === 'signed-out' ? t('pair.accountSignedOut')
            : account.status === 'identity-missing' ? t('pair.accountIdentityMissing')
              : account.status === 'timeout' ? t('pair.accountTimeout')
                : account.status === 'error' ? t('pair.accountError')
                  : account.status === 'unavailable' ? t('pair.accountUnavailable') : (account.signedIn ? t('pair.accountIdentityMissing') : t('pair.accountSignedOut'))

      return h('div', null,
        h('div', { className: 'kwr-detail-row' },
          h('h3', { style: { margin: 0 } }, t('pair.title')),
          h('button', { type: 'button', className: 'kwr-btn', onClick: onClose }, t('common.back'))),
        h(Alert, { tone: 'error', text: inlineError, onDismiss: () => setInlineError(null) }),

        h('div', { className: 'kwr-card' },
          h('div', { className: 'kwr-muted' }, t('pair.deviceOnly')),
          h('div', { className: 'kwr-detail-row', style: { marginTop: 6 } },
            h('strong', null, t('pair.localCard')),
            h('span', { className: 'kwr-muted' }, `${device?.label || '—'}`),
            h('span', { className: 'kwr-muted', style: { wordBreak: 'break-all' } }, `${t('pair.deviceUuid')}: ${device?.deviceId || '—'}`),
            device?.deviceId && h('button', { type: 'button', className: 'kwr-btn', onClick: () => copyText(device.deviceId, 'uuid') }, copiedField === 'uuid' ? t('common.copied') : t('pair.copyDeviceId'))),
          accountLine && h('div', { className: 'kwr-detail-row', style: { marginTop: 6 } },
            h('span', { className: 'kwr-chip ' + (account?.status === 'ready' ? 'kwr-chip--ok' : '') }, accountLine)),
          h('div', { className: 'kwr-muted' }, verification.reason || ''),
          h('div', { className: 'kwr-detail-row', style: { marginTop: 6 } },
            Switch({ on: Boolean(verification.requested), onToggle: toggleVerify, label: t('pair.verifyTitle'), disabled: busy || (account?.status !== 'ready' && !verification.requested) }),
            h('span', { className: 'kwr-muted' }, t('pair.verifyDesc')))),

        mode === 'choose' && h('div', { className: 'kwr-pair-cards' },
          h('button', { type: 'button', className: 'kwr-pair-card', onClick: () => { setMode('host'); setWindow(null) } },
            h('svg', { viewBox: '0 0 24 24', width: 28, height: 28, 'aria-hidden': true }, h('rect', { x: 3, y: 3, width: 8, height: 8, rx: 1, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }), h('rect', { x: 13, y: 13, width: 8, height: 8, rx: 1, fill: 'currentColor' }), h('rect', { x: 13, y: 3, width: 4, height: 4, fill: 'currentColor' }), h('rect', { x: 3, y: 13, width: 4, height: 4, fill: 'currentColor' })),
            h('strong', null, t('pair.hostCard')),
            h('span', null, t('pair.hostDesc')),
            h('span', { className: 'kwr-badge' }, t('pair.hostAction'))),
          h('button', { type: 'button', className: 'kwr-pair-card', onClick: () => setMode('join') },
            h('svg', { viewBox: '0 0 24 24', width: 28, height: 28, 'aria-hidden': true }, h('rect', { x: 3, y: 8, width: 18, height: 10, rx: 2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }), h('path', { d: 'M7 12h2M11 12h2M15 12h2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' })),
            h('strong', null, t('pair.joinCard')),
            h('span', null, t('pair.joinDesc')),
            h('span', { className: 'kwr-badge' }, t('pair.joinAction')))),

        mode === 'host' && h('div', null,
          !listeningNow && h('div', { className: 'kwr-card' },
            h('div', { className: 'kwr-muted' }, t('pair.listenOff')),
            listening?.error && h('div', { className: 'kwr-muted', style: { color: 'var(--dsw-alias-state-error-primary,#e5484d)' } }, `${t('pair.listenerFailed')}: ${listening.error}`),
            inlineError && h('div', { className: 'kwr-muted', style: { color: 'var(--dsw-alias-state-error-primary,#e5484d)' } }, inlineError),
            h('div', { className: 'kwr-detail-row', style: { marginTop: 8 } },
              h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy || enabling, onClick: enableListening }, enabling ? t('pair.connecting') : t('pair.enableListen')))),
          listeningNow && blocked && h('div', { className: 'kwr-card' },
            h('strong', null, t('pair.blockedTitle')),
            h('div', { className: 'kwr-muted', style: { marginTop: 6 } }, verification.reason || inlineError || t('pair.accountSignedOut')),
            h('div', { className: 'kwr-muted' }, t('pair.loginHint')),
            h('div', { className: 'kwr-detail-row', style: { marginTop: 8 } },
              h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: starting || busy, onClick: disableAndGenerate }, starting ? t('pair.connecting') : t('pair.disableAndGenerate')),
              h('button', { type: 'button', className: 'kwr-btn', onClick: refreshStatus }, t('pair.refreshStatus')))),
          listeningNow && !blocked && h('div', null,
            window_ && remaining > 0
              ? h(React.Fragment, null,
                  h('div', { className: 'kwr-code' }, window_.code),
                  h('div', { className: 'kwr-detail-row', style: { marginTop: 8 } },
                    h('span', { className: 'kwr-badge kwr-badge--warn' }, `${t('pair.expiresIn')} ${remaining}s`),
                    h('button', { type: 'button', className: 'kwr-btn', onClick: copyCode }, copied ? t('common.copied') : t('common.copy')),
                    h('button', { type: 'button', className: 'kwr-btn', disabled: starting, onClick: generate }, t('pair.regenerate'))),
                  listening && listening.port && h('div', { className: 'kwr-muted' }, `${t('pair.listenAt')} ${listening.host}:${listening.port}`),
                  window_.accountFingerprint && h('div', { className: 'kwr-muted', style: { wordBreak: 'break-all' } },
                    `${t('pair.fingerprintLocal')}: ${window_.accountFingerprint}`,
                    h('button', { type: 'button', className: 'kwr-btn', style: { marginLeft: 6 }, onClick: () => copyText(window_.accountFingerprint, 'fp') }, copiedField === 'fp' ? t('common.copied') : t('pair.fingerprintCopy'))),
                  !window_.accountFingerprint && h('div', { className: 'kwr-muted' },
                    fingerprintBusy ? t('pair.fingerprintPending') : `${t('pair.fingerprintUnavailable')}: ${fingerprintError || (account?.status === 'ready' ? t('pair.fingerprintPending') : accountLine)}`))
              : h('div', { className: 'kwr-card' },
                  h('div', { className: 'kwr-muted' }, starting ? t('pair.connecting') : (window_ ? t('pair.expired') : t('pair.hostDesc'))),
                  h('div', { className: 'kwr-detail-row', style: { marginTop: 8 } },
                    h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: starting, onClick: generate }, window_ ? t('pair.regenerate') : t('pair.hostAction')))))),

        mode === 'join' && h('div', null,
          verify && h('div', { className: 'kwr-muted', style: { marginBottom: 8 } }, t('pair.fingerprintHint')),
          h('div', { className: 'kwr-detail-row' },
            h('input', { className: 'kwr-input', placeholder: t('pair.address'), 'aria-label': t('pair.address'), value: url, onChange: (event) => setUrl(event.target.value) })),
          h('div', { className: 'kwr-detail-row' },
            h('input', { className: 'kwr-input', placeholder: t('pair.code'), 'aria-label': t('pair.code'), value: code, onChange: (event) => setCode(event.target.value) })),
          joinFingerprint && h('div', { className: 'kwr-muted', style: { wordBreak: 'break-all', marginBottom: 6 } },
            `${t('pair.fingerprintLocal')}: ${joinFingerprint}`,
            h('button', { type: 'button', className: 'kwr-btn', style: { marginLeft: 6 }, onClick: () => copyText(joinFingerprint, 'join-fp') }, copiedField === 'join-fp' ? t('common.copied') : t('pair.fingerprintCopy'))),
          h('div', { className: 'kwr-detail-row' },
            h('input', { className: 'kwr-input', placeholder: t('pair.peerFingerprint'), 'aria-label': t('pair.hostFingerprint'), value: fingerprint, onChange: (event) => setFingerprint(event.target.value) })),
          fingerprint.trim() && joinFingerprint && h('div', { className: 'kwr-muted', style: { color: fingerprint.trim() === joinFingerprint ? undefined : 'var(--dsw-alias-state-error-primary,#e5484d)' } },
            fingerprint.trim() === joinFingerprint ? t('pair.fingerprintMatch') : t('pair.fingerprintMismatch')),
          h('div', { className: 'kwr-detail-row' },
            h('button', {
              type: 'button',
              className: 'kwr-btn kwr-btn--primary',
              disabled: claiming || url.trim() === '' || code.trim() === '' || (verify && fingerprint.trim() === '') || Boolean(joinFingerprint && fingerprint.trim() && fingerprint.trim() !== joinFingerprint),
              onClick: claim,
            }, claiming ? t('pair.connecting') : t('pair.connect')))))
    }

    // ---------------------------------------------------------------- page
    function RelayPanel({ store, sidebarPref, sessionsService, workspacesService }) {
      const relay = useRelayTree(store)
      const [localPrefs, setLocalPrefs] = useLocalPrefs()
      const nativeWorkspacesSnap = useObservable(workspacesService && workspacesService.list)
      const data = { loading: !relay.tree && relay.loading, tree: relay.tree }
      const [dirsCache, setDirsCache] = useState({})
      const [expanded, setExpanded] = useState(() => new Set(['root:workspaces', 'root:peers']))
      const [activeKey, setActiveKey] = useState('root:workspaces')
      const [selection, setSelection] = useState(null)
      const [pairingOpen, setPairingOpen] = useState(false)
      const [archiveOpen, setArchiveOpen] = useState(false)
      const [sidebarOn, setSidebarOn] = useState(() => (sidebarPref ? sidebarPref.get() : true))
      const [syncEnabled, setSyncEnabled] = useState(true)
      const [syncBusy, setSyncBusy] = useState(false)
      const [actionError, setActionError] = useState(null)
      const [actionNotice, setActionNotice] = useState(null)
      const [busy, setBusy] = useState(false)
      const [newGroupDialog, setNewGroupDialog] = useState(false)
      useEffect(() => {
        if (!actionError) return undefined
        const timer = setTimeout(() => setActionError(null), 8000)
        return () => clearTimeout(timer)
      }, [actionError])
      const alive = useRef(true)
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])
      useEffect(() => {
        if (!sidebarPref || typeof sidebarPref.subscribe !== 'function') return undefined
        setSidebarOn(sidebarPref.get())
        return sidebarPref.subscribe((value) => { if (alive.current) setSidebarOn(value) })
      }, [sidebarPref])
      const treeEnabled = relay.tree && typeof relay.tree.enabled === 'boolean' ? relay.tree.enabled : null
      useEffect(() => {
        if (typeof treeEnabled === 'boolean') setSyncEnabled(treeEnabled)
      }, [treeEnabled])

      const notify = useCallback((text) => setActionNotice(text), [])

      const load = useCallback(() => store.refresh(), [store])

      const run = useCallback((fn, successText) => {
        setBusy(true)
        setActionError(null)
        return fn().then(async (value) => {
          if (value && value.ok === false) throw new Error(value.error || t('error.generic'))
          setActionNotice(typeof successText === 'function' ? successText(value) : (successText || null))
          await store.refresh()
          return value === undefined ? true : value
        }).catch((error) => {
          if (alive.current) setActionError(describeError(error))
          return false
        }).finally(() => { if (alive.current) setBusy(false) })
      }, [store])

      const toggleSync = useCallback(async (next) => {
        if (syncBusy) return
        const previous = syncEnabled
        setSyncEnabled(next)
        setSyncBusy(true)
        setActionError(null)
        try {
          const value = await remote('saveSettings', { patch: { enabled: next } })
          if (!value || value.ok === false) throw new Error((value && value.error) || t('error.generic'))
          setSyncEnabled(typeof value.enabled === 'boolean' ? value.enabled : next)
          await store.refresh()
        } catch (error) {
          setSyncEnabled(previous)
          setActionError(describeError(error))
        } finally {
          setSyncBusy(false)
        }
      }, [syncBusy, syncEnabled, store])

      const updateSidebarView = async (patch) => {
        const previous = localPrefs.sidebarView
        setLocalPrefs({ sidebarView: { ...previous, ...patch } })
        try {
          const value = await remote('saveSidebarPreferences', { options: { sidebarView: patch } })
          if (!value || value.ok === false) throw new Error((value && value.error) || t('error.generic'))
          return true
        } catch (error) {
          setLocalPrefs({ sidebarView: previous })
          setActionError(describeError(error))
          return false
        }
      }

      const fetchDirs = useCallback((shareId, dir) => {
        const key = shareId + '::' + dir
        return remote('shareDirs', { options: { shareId, dir } })
          .then((payload) => {
            if (!alive.current) return
            setDirsCache((cache) => ({ ...cache, [key]: payload }))
          })
          .catch(() => {
            if (!alive.current) return
            setDirsCache((cache) => ({ ...cache, [key]: { ok: false, dirs: [], unreadable: true } }))
          })
      }, [])

      const toggleExpand = useCallback((key) => {
        const opening = !expanded.has(key)
        // Lazy directory fetches are side effects of the event, never of a
        // state-updater callback (which React may run more than once).
        if (opening) {
          const segments = key.split(':')
          if (segments[0] === 'ws') {
            const ws = data.tree?.workspaces?.find((workspace) => 'ws:' + workspace.id === key)
            if (ws && ws.shareId && !dirsCache[ws.shareId + '::']) fetchDirs(ws.shareId, '')
          } else if (segments[0] === 'share') {
            const shareId = segments[1]
            if (shareId && !dirsCache[shareId + '::']) fetchDirs(shareId, '')
          } else if (segments[0] === 'dir') {
            const shareId = segments[1]
            const rel = segments.slice(2).join(':')
            if (!dirsCache[shareId + '::' + rel]) fetchDirs(shareId, rel)
          }
        }
        setExpanded((current) => {
          const next = new Set(current)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }, [data.tree, dirsCache, expanded, fetchDirs])

      // A workspace row's share children live behind the workspace node; wire its
      // expansion to the share's root dir fetch too.
      useEffect(() => {
        if (!data.tree) return
        for (const key of expanded) {
          const segments = key.split(':')
          if (segments[0] === 'ws') {
            const ws = data.tree.workspaces.find((workspace) => 'ws:' + workspace.id === key)
            if (ws && ws.shareId && !dirsCache[ws.shareId + '::']) fetchDirs(ws.shareId, '')
          }
        }
      }, [expanded, data.tree, dirsCache, fetchDirs])

      const model = useTreeModel(data, dirsCache)
      const visible = useMemo(() => flattenVisible(model, expanded, dirsCache), [model, expanded, dirsCache])

      const onTreeKeyDown = useCallback((event) => {
        const origin = event.target
        if (origin && origin !== event.currentTarget && typeof origin.closest === 'function' && origin.closest('button, input, select, textarea, a, [role="switch"]')) return
        const index = visible.findIndex((item) => item.node.key === activeKey)
        if (index === -1) return
        const item = visible[index]
        const move = (nextIndex) => {
          if (nextIndex < 0 || nextIndex >= visible.length) return
          event.preventDefault()
          const key = visible[nextIndex].node.key
          setActiveKey(key)
          // Roving tabindex: focus follows the active row.
          const el = event.currentTarget.querySelector(`[data-key="${CSS.escape(key)}"]`)
          if (el) el.focus()
        }
        switch (event.key) {
          case 'ArrowDown': move(index + 1); break
          case 'ArrowUp': move(index - 1); break
          case 'Home': move(0); break
          case 'End': move(visible.length - 1); break
          case 'ArrowRight':
            event.preventDefault()
            if (item.expandable && !item.expanded) toggleExpand(item.node.key)
            else if (index + 1 < visible.length && visible[index + 1].parentKey === item.node.key) move(index + 1)
            break
          case 'ArrowLeft':
            event.preventDefault()
            if (item.expandable && item.expanded) toggleExpand(item.node.key)
            else if (item.parentKey) {
              const parentIndex = visible.findIndex((entry) => entry.node.key === item.parentKey)
              if (parentIndex !== -1) move(parentIndex)
            }
            break
          case 'Enter':
          case ' ':
            event.preventDefault()
            setSelection({ key: item.node.key, item })
            if (item.node.kind === 'peer') setPairingOpen(false)
            break
          default:
        }
      }, [visible, activeKey, toggleExpand])

      const tree = data.tree
      const sidebarView = normalizeSidebarView({ ...(tree && tree.sidebarView ? tree.sidebarView : {}), ...localPrefs.sidebarView })
      const counts = tree?.counts
      const status = tree

      const renderLeading = (item) => {
        const node = item.node
        if (node.kind === 'group') {
          return node.group.color
            ? h('span', { className: 'kwr-dot', style: { background: node.group.color }, 'aria-hidden': true })
            : h(Dot, {})
        }
        if (node.kind === 'workspace' || node.kind === 'share') {
          const health = (node.share || {}).health
          const peerErrors = health && Array.isArray(health.peers) ? health.peers.filter((peer) => peer.error || peer.failed > 0) : []
          const tone = health?.lastError || peerErrors.length > 0 ? 'err' : health?.lastAt ? 'ok' : null
          return h(Dot, { tone })
        }
        if (node.kind === 'peer') {
          const meta = node.peer.meta
          const tone = meta && meta.error ? 'warn' : meta && meta.at ? 'ok' : null
          return h(Dot, { tone })
        }
        if (node.kind === 'dir') {
          return h(RuleBadge, { mode: item.node.mode })
        }
        return null
      }

      const renderTrailing = (item) => {
        const node = item.node
        if (node.kind === 'workspace' && node.share) {
          return h('span', { className: 'kwr-node-actions' },
            h(ModeBadge, { mode: node.share.mode }),
            Switch({
              on: node.share.syncEnabled !== false,
              disabled: busy,
              onToggle: (next) => run(() => remote('saveShare', { share: { shareId: node.share.shareId, syncEnabled: next } }), t('common.updated')),
              label: t('peer.toggle'),
            }))
        }
        if (node.kind === 'workspace' && !node.share) {
          return h('span', { className: 'kwr-node-actions' },
            h('button', {
              type: 'button',
              className: 'kwr-btn',
              disabled: busy,
              onClick: (event) => {
                event.stopPropagation()
                run(() => remote('saveShare', { share: { rootPath: node.workspace.path, title: node.workspace.title, workspaceId: node.workspace.id } }), t('common.saved'))
              },
            }, t('tree.register')))
        }
        if (node.kind === 'share') {
          return h('span', { className: 'kwr-node-actions' },
            h(ModeBadge, { mode: node.share.mode }),
            Switch({
              on: node.share.syncEnabled !== false,
              disabled: busy,
              onToggle: (next) => run(() => remote('saveShare', { share: { shareId: node.share.shareId, syncEnabled: next } }), t('common.updated')),
              label: t('peer.toggle'),
            }))
        }
        if (node.kind === 'dir') {
          const order = ['inherit', 'include', 'exclude', 'pause']
          const current = item.node.ruleSource === 'default' ? 'inherit' : item.node.mode
          const nextMode = order[(order.indexOf(current) + 1) % order.length]
          return h('span', { className: 'kwr-node-actions' },
            h('button', {
              type: 'button',
              className: 'kwr-icon-btn',
              title: `${t('rule.cycle')} → ${t('rule.' + nextMode)}`,
              'aria-label': `${t('rule.cycle')}: ${item.node.rel}`,
              disabled: busy,
              onClick: (event) => {
                event.stopPropagation()
                setRuleRefresh(item.node.shareId, item.node.rel, nextMode)
              },
            }, '⟳'))
        }
        if (node.kind === 'peer') {
          return h('span', { className: 'kwr-node-actions' },
            Switch({
              on: node.peer.enabled !== false,
              disabled: busy,
              onToggle: (next) => run(() => remote('savePeer', { peer: { peerId: node.peer.peerId, kind: node.peer.kind, enabled: next } }), t('common.updated')),
              label: t('peer.toggle'),
            }))
        }
        return h('span', { className: 'kwr-node-actions' })
      }

      const treeRow = (item) => h(TreeNodeRow, {
        key: item.node.key,
        item,
        activeKey,
        selected: selection,
        onActivate: setActiveKey,
        onToggle: toggleExpand,
        onSelect: (selected) => { setSelection({ key: selected.node.key, item: selected }); if (selected.node.kind === 'peer') setPairingOpen(false) },
        renderActions: { leading: renderLeading, trailing: renderTrailing },
      })

      // Keep the live expanded set in a ref so async handlers can refresh the
      // directories of exactly the rows the user has open.
      const expandedRef = useRef(expanded)
      useEffect(() => { expandedRef.current = expanded }, [expanded])

      const reloadShareDirs = useCallback((shareId) => {
        const fetchOne = (key) => {
          const [sid, rel] = key.split('::')
          fetchDirs(sid, rel)
        }
        for (const key of expandedRef.current) {
          const segments = key.split(':')
          if (segments[0] === 'dir' && segments[1] === shareId) {
            fetchOne(shareId + '::' + segments.slice(2).join(':'))
          } else if ((segments[0] === 'share' && segments[1] === shareId) || segments[0] === 'ws') {
            fetchOne(shareId + '::')
          }
        }
      }, [fetchDirs])

      const setRuleRefresh = useCallback((shareId, rel, mode) => {
        return run(() => remote('setTreeRule', { options: { shareId, rel, mode } }).then((result) => {
          if (result && result.ok) {
            setDirsCache((cache) => {
              const next = { ...cache }
              for (const key of Object.keys(next)) if (key.startsWith(shareId + '::')) delete next[key]
              return next
            })
            reloadShareDirs(shareId)
          }
          return result
        }), t('common.updated'))
      }, [run, reloadShareDirs])

      const shareFromSelection = () => {
        if (!selection || !tree) return null
        const node = selection.item.node
        if (node.kind === 'workspace') {
          const ws = tree.workspaces.find((workspace) => 'ws:' + workspace.id === node.key)
          return ws && ws.shareId ? tree.shares.find((share) => share.shareId === ws.shareId) ?? null : null
        }
        if (node.kind === 'share') {
          return tree.shares.find((share) => 'share:' + share.shareId === node.key) ?? null
        }
        return null
      }

      const peerFromSelection = () => {
        if (!selection || !tree) return null
        const node = selection.item.node
        return node.kind === 'peer' ? tree.peers.find((peer) => 'peer:' + peer.peerId === node.key) ?? null : null
      }

      const detail = () => {
        if (pairingOpen) {
          return h(PairingGuide, {
            listening: tree?.listening,
            account: tree?.accountInfo ?? null,
            sameAccountRequired: Boolean(tree?.sameAccountRequired),
            busy,
            onClose: () => setPairingOpen(false),
            onOpenCode: () => remote('pairingOpen'),
            onClaim: (options) => run(() => remote('pairingClaim', { options })),
            onSaveSettings: (patch) => remote('saveSettings', { patch }),
            onReload: () => load(),
            device: tree?.device ?? null,
            onStatus: () => remote('pairingStatus'),
            onFingerprint: (options) => remote('pairingFingerprint', { options }),
            notify,
          })
        }
        if (!selection) {
          return h('div', null,
            h('h3', null, t('tree.overview')),
            h('div', { className: 'kwr-detail-row' },
              counts && h('span', { className: 'kwr-chip' }, `${t('status.shares')} ${counts.sharesEnabled}/${counts.shares}`),
              counts && h('span', { className: 'kwr-chip' }, `${t('status.peers')} ${counts.peersEnabled}/${counts.peers}`),
              counts && h('span', { className: 'kwr-chip' }, `${t('status.queue')} ${counts.queueDepth}`),
              counts && h('span', { className: 'kwr-chip' }, `${t('status.conflicts')} ${counts.conflicts}`)),
            h('div', { className: 'kwr-detail-row' },
              h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', onClick: () => setPairingOpen(true) }, t('tree.addPeer')),
              h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => run(() => remote('syncNow', { options: {} }), (value) => syncOutcomeNotice(value, null).text) }, t('share.syncNow')),
              h(OverflowThresholdControl, {
                value: sidebarView.overflowThreshold,
                disabled: Boolean(busy),
                onCommit: (next) => updateSidebarView({ overflowThreshold: next }),
              })),
            h('div', { className: 'kwr-muted' }, t('detail.overview.hint')))
        }
        const node = selection.item.node
        if (node.kind === 'workspace' || node.kind === 'share') {
          const share = shareFromSelection()
          if (!share) {
            const workspace = (tree?.workspaces ?? []).find((entry) => 'ws:' + entry.id === node.key) ?? node.workspace
            if (!workspace) return h('div', { className: 'kwr-muted' }, t('tree.register'))
            return h('div', null,
              h('h3', null, workspace.title || workspace.path),
              h('div', { className: 'kwr-detail-row' }, h('span', { className: 'kwr-muted' }, `${t('share.path')}: ${workspace.path}`)),
              h('div', { className: 'kwr-detail-row' },
                h('span', { className: 'kwr-muted' }, t('group.moveTo')),
                h('select', {
                  className: 'kwr-select', value: workspace.group || '', 'aria-label': t('group.moveTo'), disabled: busy,
                  onChange: (event) => run(() => remote('assignGroup', { options: { kind: 'workspace', key: workspace.id, groupId: event.target.value || null } }), t('common.updated')),
                },
                  h('option', { value: '' }, t('group.none')),
                  (tree?.groups ?? []).map((entry) => h('option', { key: entry.id, value: entry.id }, entry.title)))),
              h('div', { className: 'kwr-detail-row' },
                h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => run(() => remote('saveShare', { share: { rootPath: workspace.path, title: workspace.title, workspaceId: workspace.id } }), t('common.saved')) }, t('tree.register'))))
          }
          const health = share.health
          const peerErrors = health && Array.isArray(health.peers) ? health.peers.filter((peer) => peer.error || peer.failed > 0) : []
          const peerRows = (share.peers && share.peers.length > 0 ? share.peers : (tree?.peers ?? []).filter((peer) => peer.enabled !== false).map((peer) => ({ peerId: peer.peerId, direction: 'both' })))
          return h('div', null,
            h('h3', null, `${t('detail.title.share')} · ${share.title}`),
            h('div', { className: 'kwr-detail-row' },
              h('span', { className: 'kwr-muted' }, `${t('share.path')}: ${share.rootPath}`)),
            h('div', { className: 'kwr-detail-row' },
              h('span', { className: 'kwr-muted' }, t('group.moveTo')),
              h('select', {
                className: 'kwr-select', value: share.group || '', 'aria-label': t('group.moveTo'), disabled: busy,
                onChange: (event) => run(() => remote('assignGroup', { options: { kind: 'share', key: share.shareId, groupId: event.target.value || null } }), t('common.updated')),
              },
                h('option', { value: '' }, t('group.none')),
                (tree?.groups ?? []).map((entry) => h('option', { key: entry.id, value: entry.id }, entry.title)))),
            h('div', { className: 'kwr-detail-row' },
              h('span', { className: 'kwr-muted' }, t('share.mode')),
              h('select', {
                className: 'kwr-select',
                value: share.mode,
                disabled: busy,
                'aria-label': t('share.mode'),
                onChange: (event) => run(() => remote('saveShare', { share: { shareId: share.shareId, mode: event.target.value } }), t('common.updated')),
              },
                h('option', { value: 'send-receive' }, t('mode.send-receive')),
                h('option', { value: 'send-only' }, t('mode.send-only')),
                h('option', { value: 'receive-only' }, t('mode.receive-only'))),
              Switch({
                on: share.syncEnabled !== false,
                disabled: busy,
                onToggle: (next) => run(() => remote('saveShare', { share: { shareId: share.shareId, syncEnabled: next } }), t('common.updated')),
                label: t('peer.toggle'),
              }),
              h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => run(() => remote('syncNow', { options: { shareId: share.shareId } }), (value) => syncOutcomeNotice(value, share).text) }, t('share.syncNow'))),
            h(SessionScopeEditor, {
              key: 'session-scope', share, busy, run, sessionsService,
              nativeWorkspace: (nativeWorkspacesSnap?.items ?? []).find((entry) => entry.workspaceId === share.workspaceId) ?? null,
            }),
            health && h('div', { className: 'kwr-detail-row' },
              h('span', { className: 'kwr-muted', style: (health.lastError || peerErrors.length > 0) ? { color: 'var(--dsw-alias-state-error-primary,#e5484d)' } : null },
                `${t('share.health')}: ${health.lastError || (peerErrors.length > 0 ? peerErrors.map((peer) => `${peer.peerId} (${peer.error || peer.failed})`).join(' · ') : t('share.noErrors'))} · ${formatWhen(health.lastAt)}`)),
            h('div', { className: 'kwr-muted', style: { margin: '4px 0' } }, t('detail.peers')),
            peerRows.map((binding) => {
              const peer = (tree?.peers ?? []).find((entry) => entry.peerId === binding.peerId)
              return h('div', { className: 'kwr-detail-row', key: binding.peerId },
                h('span', { className: 'kwr-peerchip', title: binding.peerId }, peer ? peer.label || peer.peerId : binding.peerId),
                h('select', {
                  className: 'kwr-select',
                  value: binding.direction,
                  disabled: busy,
                  'aria-label': t('detail.direction'),
                  onChange: (event) => {
                    const peers = peerRows.map((row) => row.peerId === binding.peerId ? { peerId: row.peerId, direction: event.target.value } : { peerId: row.peerId, direction: row.direction })
                    run(() => remote('saveShare', { share: { shareId: share.shareId, peers } }), t('common.updated'))
                  },
                },
                  h('option', { value: 'both' }, t('dir2.both')),
                  h('option', { value: 'send' }, t('dir2.send')),
                  h('option', { value: 'receive' }, t('dir2.receive')),
                  h('option', { value: 'off' }, t('dir2.off'))))
            }),
            h('div', { className: 'kwr-detail-row', style: { marginTop: 12 } },
              h('button', {
                type: 'button',
                className: 'kwr-btn kwr-btn--danger',
                disabled: busy,
                onClick: () => { if (window.confirm(t('share.removeConfirm'))) run(() => remote('removeShare', { shareId: share.shareId }), t('common.removed')) },
              }, t('share.remove'))))
        }
        if (node.kind === 'peer') {
          const peer = peerFromSelection()
          if (!peer) return h('div', { className: 'kwr-muted' }, t('detail.overview.hint'))
          return h(PeerDetail, { peer, busy, run })
        }
        if (node.kind === 'dir') {
          const order = ['inherit', 'include', 'exclude', 'pause']
          const current = node.ruleSource === 'default' ? 'inherit' : node.mode
          return h('div', null,
            h('h3', null, `${t('detail.title.dir')} · ${node.rel}`),
            h('div', { className: 'kwr-detail-row kwr-rule-group', role: 'radiogroup', 'aria-label': t('detail.title.dir') },
              order.map((mode) => h('button', {
                key: mode,
                type: 'button',
                role: 'radio',
                'aria-checked': current === mode ? 'true' : 'false',
                className: 'kwr-rule-opt' + (current === mode ? ' is-active' : ''),
                disabled: busy,
                onClick: () => setRuleRefresh(node.shareId, node.rel, mode),
              }, t('rule.' + mode)))),
            h('div', { className: 'kwr-muted' },
              t('rule.source.' + (node.ruleSource || 'default'))))
        }
        if (node.kind === 'group') {
          const group = node.group ?? {}
          if (!group.id) return h('div', { className: 'kwr-muted' }, node.empty ? t('group.empty') : t('detail.overview.hint'))
          const members = (tree?.workspaces ?? []).filter((workspace) => workspace.group === group.id)
          const stored = (tree?.groups ?? []).find((entry) => entry.id === group.id) ?? group
          return h(GroupDetail, {
            group: stored, members, groups: tree?.groups ?? [], shares: tree?.shares ?? [], busy, run,
            onAdded: (parentId) => setExpanded((current) => {
              const next = new Set(current)
              next.add('grp:' + parentId)
              let cursor = tree?.groups?.find((entry) => entry.id === parentId)?.parentId || null
              const seen = new Set()
              while (cursor && !seen.has(cursor)) {
                seen.add(cursor)
                next.add('grp:' + cursor)
                cursor = tree?.groups?.find((entry) => entry.id === cursor)?.parentId || null
              }
              return next
            }),
          })
        }
        return h('div', { className: 'kwr-muted' }, t('detail.overview.hint'))
      }

      return h('div', { className: 'kwr-root' },
        h(Styles),
        h(SidebarStyles),
        h('div', { className: 'kwr-head' },
          h('h1', { className: 'kwr-title' }, t('panel.title')),
          h('div', { className: 'kwr-chips' },
            status && h('span', { className: 'kwr-chip' }, `${t('status.device')}: ${status.device.label}`),
            status && h('span', { className: 'kwr-chip ' + (status.listening && status.listening.listening ? 'kwr-chip--ok' : 'kwr-chip--warn') },
              `${t('status.listen')} ${status.listening && status.listening.port ? status.listening.port : '—'}`),
            counts && h('span', { className: 'kwr-chip' }, `${t('status.shares')} ${counts.sharesEnabled}/${counts.shares}`),
            counts && h('span', { className: 'kwr-chip' }, `${t('status.peers')} ${counts.peersEnabled}/${counts.peers}`),
            counts && h('span', { className: 'kwr-chip ' + (counts.conflicts > 0 ? 'kwr-chip--warn' : '') }, `${t('status.conflicts')} ${counts.conflicts}`),
            counts && counts.mappingsPending > 0 && h('span', { className: 'kwr-chip kwr-chip--warn' }, `${t('banner.mappings')} ${counts.mappingsPending}`),
            status && status.accountInfo?.signedIn && h('span', { className: 'kwr-chip kwr-chip--ok' },
              `${t('status.accountSignedIn')}${status.accountInfo.name ? ': ' + status.accountInfo.name : ''}`),
            h('span', { key: 'sync-switch', className: 'kwr-chip kwr-switch-chip' },
              h('span', null, t('panel.syncEngine')),
              Switch({ on: syncEnabled, onToggle: toggleSync, label: t('panel.syncEngine'), disabled: syncBusy || !relay.tree })),
            sidebarPref && h('span', { key: 'beautify-switch', className: 'kwr-chip kwr-switch-chip' },
              h('span', null, t('panel.sidebarBeautify')),
              Switch({ on: sidebarOn, onToggle: (next) => sidebarPref.set(next), label: t('panel.sidebarBeautify') })),
            h('button', { type: 'button', className: 'kwr-btn', onClick: load, disabled: busy }, t('common.refresh')),
            h('button', {
              type: 'button', className: 'kwr-btn' + (archiveOpen ? ' kwr-btn--primary' : ''),
              'aria-pressed': archiveOpen ? 'true' : 'false', onClick: () => setArchiveOpen((value) => !value),
            }, archiveOpen ? t('common.back') : t('sessions.archived')),
            sidebarPref && h('button', {
              type: 'button', className: 'kwr-btn', 'aria-pressed': sidebarOn ? 'true' : 'false',
              title: t('sidebar.takeoverLabel'), onClick: () => sidebarPref.set(!sidebarOn),
            }, sidebarOn ? t('sidebar.useNative') : t('sidebar.enableGrouped')),
            h('button', {
              type: 'button',
              className: 'kwr-btn',
              disabled: busy,
              onClick: () => setNewGroupDialog(true),
            }, t('group.new')),
            h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', onClick: () => setPairingOpen(true) }, t('tree.addPeer')))),

        h(Alert, { tone: 'error', text: actionError, onDismiss: () => setActionError(null) }),
        newGroupDialog && h(TextPromptDialog, {
          key: 'panel-new-group', title: t('group.new'), inputLabel: t('group.namePlaceholder'), initial: '', confirmLabel: '确定',
          busy, onClose: () => { if (!busy) setNewGroupDialog(false) },
          onSubmit: async (name) => {
            const clean = String(name || '').trim()
            if (!clean) return
            const ok = await run(() => remote('saveGroup', { options: { title: clean } }), t('common.saved'))
            if (ok) setNewGroupDialog(false)
          },
        }),
        h(Alert, { tone: 'warn', text: actionNotice, onDismiss: () => setActionNotice(null) }),
        relay.error && h('div', { className: 'kwr-muted', role: 'status' }, '宿主连接暂时不可用，正在自动重试；其余界面操作保持可用。'),
        tree && (() => {
          const known = new Map((tree.groups || []).map((group) => [group.id, group]))
          const hiddenIds = (localPrefs.hiddenGroups || []).filter((id) => known.has(id))
          if (hiddenIds.length === 0) return null
          const under = (groupId, rootId) => {
            let cursor = groupId
            const seen = new Set()
            while (cursor && !seen.has(cursor)) {
              if (cursor === rootId) return true
              seen.add(cursor)
              cursor = known.get(cursor)?.parentId || null
            }
            return false
          }
          return h('div', { className: 'kwr-banner', 'data-hidden-groups': 'true' }, [
            h('strong', { key: 'title' }, t('panel.hiddenTitle')),
            h('div', { key: 'hint', className: 'kwr-muted' }, t('panel.hiddenHint')),
            ...hiddenIds.map((id) => {
              const group = known.get(id)
              const count = (tree.workspaces || []).filter((workspace) => workspace.group && under(workspace.group, id)).length
              return h('div', { key: id, className: 'kwr-detail-row' },
                h('span', null, group.title),
                h('span', { className: 'kwr-muted' }, t('panel.hiddenCount', { count })),
                h('button', {
                  type: 'button', className: 'kwr-btn', disabled: busy,
                  onClick: () => setLocalPrefs({ hiddenGroups: (readLocalPrefs().hiddenGroups || []).filter((entry) => entry !== id) }),
                }, t('panel.restore')))
            }),
          ])
        })(),
        status && status.listening && status.listening.listening && !status.listening.tls && h(Alert, { tone: 'warn', text: t('status.insecure') }),
        data.loading && h('div', { className: 'kwr-muted' }, t('common.loading')),

        tree && (tree.conflictsPending?.length ?? 0) > 0 && h('div', null,
          h('div', { className: 'kwr-muted', style: { marginBottom: 4 } }, `${tree.conflictsPending.length} ${t('banner.conflicts')}`),
          tree.conflictsPending.map((conflict) => h(ConflictRow, {
            key: conflict.shareId + conflict.rel,
            conflict,
            busy,
            onResolve: (target, decision) => run(() => remote('resolveConflict', {
              options: { shareId: target.shareId, peerId: target.peerId, rel: target.rel, decision },
            }), t('common.done')),
          }))),

        tree && (tree.mappingsPending?.length ?? 0) > 0 && h('div', null,
          h('div', { className: 'kwr-muted', style: { marginBottom: 4 } }, `${tree.mappingsPending.length} ${t('banner.mappings')}`),
          tree.mappingsPending.map((mapping) => h(MappingRow, {
            key: mapping.shareId,
            mapping,
            busy,
            onMap: (target, rootPath) => run(() => remote('mapShare', { options: { shareId: target.shareId, rootPath, title: target.title, mode: target.mode } }), t('common.done')),
            onDismiss: (target) => run(() => remote('dismissMapping', { shareId: target.shareId }), t('common.done')),
          }))),

        tree && (tree.bulkDeletes?.length ?? 0) > 0 && h('div', null,
          h('div', { className: 'kwr-muted', style: { marginBottom: 4 } }, t('sessions.bulkTitle')),
          tree.bulkDeletes.map((pending) => h('div', { className: 'kwr-banner', key: pending.shareId + pending.peerId },
            h('div', { className: 'kwr-detail-row' },
              h('strong', null, `${pending.peerId} · ${pending.count} ${t('sessions.bulkTitle')}`),
              h('span', { className: 'kwr-muted' }, pending.reason || '')),
            h('div', { className: 'kwr-detail-row' },
              h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy, onClick: () => run(() => remote('acceptBulkDelete', { options: { shareId: pending.shareId, peerId: pending.peerId } }), t('sessions.bulkAccept')) }, t('sessions.bulkAccept')),
              h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => run(() => remote('dismissBulkDelete', { options: { shareId: pending.shareId, peerId: pending.peerId } }), t('common.cancel')) }, t('sessions.bulkDismiss')))))),

        archiveOpen
          ? h('div', { key: 'archive', className: 'kwr-detail kwr-sb-archive' },
            h(SessionArchive, { peers: tree?.peers ?? [], busy, run, sessionsService }))
          : !data.loading && h('div', { key: 'layout', className: 'kwr-layout' },
            h('div', {
              className: 'kwr-tree',
              role: 'tree',
              'aria-label': t('panel.title'),
              onKeyDown: onTreeKeyDown,
            }, visible.map(treeRow)),
            h('div', { className: 'kwr-detail' }, detail())))
    }

    function SessionArchive({ peers, busy, run, sessionsService }) {
      const nativeSessions = useObservable(sessionsService && sessionsService.list)
      const [state, setState] = useState({ loading: true, archived: [], local: [], error: null })
      const [selected, setSelected] = useState(null)
      const alive = useRef(true)
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])
      const load = useCallback(() => {
        if (alive.current) setState((current) => ({ ...current, loading: true, error: null }))
        return remote('sessionList').then((payload) => {
          if (!alive.current) return
          if (payload && payload.ok === false) throw new Error(payload.error || t('error.generic'))
          setState({ loading: false, archived: payload?.archived ?? [], local: payload?.local ?? [], error: null })
        }).catch((error) => {
          if (!alive.current) return
          setState((current) => ({ ...current, loading: false, error: describeError(error) }))
        })
      }, [])
      useEffect(() => { load() }, [load])

      const byId = nativeSessions && nativeSessions.byId ? nativeSessions.byId : {}
      const titleFor = (id) => sessionTitleOf(byId[id], id, t('sidebar.newSession'))
      const archived = state.archived
      const local = state.local.filter((session) => !archived.some((unit) => unit.rootSessionId === session.sessionId))
      const selectedUnit = selected && selected.type === 'unit'
        ? archived.find((unit) => unit.rootSessionId === selected.id)
        : null
      const selectedLocal = selected && selected.type === 'local'
        ? local.find((session) => session.sessionId === selected.id)
        : null

      return h('div', { className: 'kwr-sb-archive' }, [
        h('div', { key: 'head', className: 'kwr-sb-archive-head' }, [
          h('h3', { key: 'title' }, t('sessions.archived')),
          h('button', { key: 'refresh', type: 'button', className: 'kwr-btn', disabled: busy || state.loading, onClick: load }, t('sessions.refresh')),
          state.loading && h('span', { key: 'loading', className: 'kwr-muted' }, t('common.loading')),
        ]),
        state.error && h(Alert, { key: 'error', tone: 'error', text: state.error, onDismiss: () => setState((current) => ({ ...current, error: null })) }),
        h('div', { key: 'grid', className: 'kwr-sb-archive-grid' }, [
          h('div', { key: 'list', className: 'kwr-sb-archive-list' }, [
            h('div', { key: 'archived-head', className: 'kwr-sb-archive-sub' }, `${t('sessions.archived')} · ${archived.length}`),
            archived.length === 0 && h('div', { key: 'archived-empty', className: 'kwr-muted' }, t('sessions.emptyArchived')),
            archived.map((unit) => {
              const label = titleFor(unit.rootSessionId)
              return h('button', {
                key: 'unit:' + unit.rootSessionId, type: 'button', className: 'kwr-sb-archive-row',
                title: unit.rootSessionId, 'aria-label': `${label} — ${unit.rootSessionId}`,
                'data-selected': selectedUnit && selected.id === unit.rootSessionId ? 'true' : 'false',
                onClick: () => setSelected({ type: 'unit', id: unit.rootSessionId }),
              }, [
                h('span', { key: 'label', className: 'kwr-sb-archive-label' }, label),
                (unit.branches && unit.branches.length > 0) && h('span', { key: 'branch', className: 'kwr-chip kwr-chip--warn' }, t('sessions.branches')),
              ])
            }),
            h('div', { key: 'local-head', className: 'kwr-sb-archive-sub' }, t('sessions.local')),
            state.loading && local.length === 0 && h('div', { key: 'local-loading', className: 'kwr-muted' }, t('common.loading')),
            !state.loading && local.length === 0 && h('div', { key: 'local-empty', className: 'kwr-muted' }, t('sessions.emptyLocal')),
            local.map((session) => {
              const label = titleFor(session.sessionId)
              return h('button', {
                key: 'local:' + session.sessionId, type: 'button', className: 'kwr-sb-archive-row',
                title: session.sessionId, 'aria-label': `${label} — ${session.sessionId}`,
                'data-selected': selectedLocal && selected.id === session.sessionId ? 'true' : 'false',
                onClick: () => setSelected({ type: 'local', id: session.sessionId }),
              }, [
                h('span', { key: 'label', className: 'kwr-sb-archive-label' }, label),
                session.live && h('span', { key: 'live', className: 'kwr-chip kwr-chip--warn' }, t('sessions.live')),
              ])
            }),
          ]),
          h('div', { key: 'detail', className: 'kwr-sb-archive-detail' }, (() => {
            if (selectedUnit) return h(SessionUnitDetail, {
              unit: selectedUnit, title: titleFor(selectedUnit.rootSessionId), peers: peers || [], busy, run, onChanged: load,
            })
            if (selectedLocal) return h(LocalSessionDetail, {
              session: selectedLocal, label: titleFor(selectedLocal.sessionId), busy, run, onChanged: load,
            })
            return h('div', { className: 'kwr-muted' }, t('sessions.pickHint'))
          })()),
        ]),
      ])
    }

    function SessionUnitDetail({ unit, title, peers, busy, run, onChanged }) {
      const [targetPath, setTargetPath] = useState('')
      const lanPeers = (peers || []).filter((peer) => peer.kind === 'lan')
      const branches = unit.branches || []
      const act = (fn, msg) => run(fn, msg).then((value) => { if (value) onChanged?.(); return value })
      return h('div', null,
        h('h3', null, `${t('sessions.localSession')} · ${title || unit.rootSessionId}`),
        h('div', { className: 'kwr-detail-row' },
          h('span', { className: 'kwr-chip' }, `${t('sessions.revision')} ${unit.localRevision ?? '?'}`),
          h('span', { className: 'kwr-chip' }, `${(unit.sessionIds || unit.sessions || []).length || unit.sessionCount || 0} sessions`),
          unit.takenOver && h('span', { className: 'kwr-badge kwr-badge--sync' }, `${t('sessions.takenOver')}: ${unit.takenOver.forkSessionId || ''}`)),
        branches.length === 0 && h('div', { className: 'kwr-muted' }, t('sessions.noBranches')),
        branches.map((branch) => h('div', { className: 'kwr-banner', key: branch.id },
          h('div', { className: 'kwr-detail-row' },
            h('strong', null, t('sessions.branches')),
            h('span', { className: 'kwr-muted' }, `${branch.id} · ${branch.fromDevice || ''} · seq ${branch.atSeq ?? '?'}`)),
          h('div', { className: 'kwr-detail-row' },
            h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy, onClick: () => act(() => remote('sessionResolve', { options: { rootSessionId: unit.rootSessionId, branchId: branch.id, action: 'use-remote' } }), t('common.done')) }, t('sessions.resolveUseRemote')),
            h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => act(() => remote('sessionResolve', { options: { rootSessionId: unit.rootSessionId, branchId: branch.id, action: 'fork' } }), t('common.done')) }, t('sessions.resolveFork')),
            h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => act(() => remote('sessionResolve', { options: { rootSessionId: unit.rootSessionId, branchId: branch.id, action: 'keep-local' } }), t('common.done')) }, t('sessions.resolveKeepLocal'))))),
        h('div', { className: 'kwr-muted', style: { margin: '6px 0' } }, t('sessions.push')),
        lanPeers.length === 0 && h('div', { className: 'kwr-muted' }, t('peers.empty')),
        lanPeers.map((peer) => h('div', { className: 'kwr-detail-row', key: peer.peerId },
          h('span', { className: 'kwr-peerchip' }, peer.label || peer.peerId),
          h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => act(() => remote('sessionPushToPeer', { options: { peerId: peer.peerId, rootSessionId: unit.rootSessionId } }), t('sessions.pushed')) }, t('sessions.push')))),
        h('div', { className: 'kwr-detail-row', style: { marginTop: 12 } },
          h('input', { className: 'kwr-input', placeholder: t('sessions.takeoverPath'), 'aria-label': t('sessions.takeoverPath'), value: targetPath, onChange: (event) => setTargetPath(event.target.value) }),
          h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy || targetPath.trim() === '', onClick: () => act(() => remote('sessionTakeover', { options: { rootSessionId: unit.rootSessionId, targetPath: targetPath.trim() } }), (value) => `${t('sessions.takenOver')}: ${value?.forkSessionId || ''}`).then((value) => { if (value) setTargetPath('') }) }, t('sessions.takeover'))),
        unit.origin?.sourceRootCwd && h('div', { className: 'kwr-muted' }, `${t('sessions.cwd')}: ${unit.origin.sourceRootCwd}`))
    }

    function LocalSessionDetail({ session, label, busy, run, onChanged }) {
      return h('div', null,
        h('h3', { title: session.sessionId }, `${t('sessions.localSession')} · ${label || session.sessionId}`),
        h('div', { className: 'kwr-detail-row' },
          h('span', { className: 'kwr-chip ' + (session.live ? 'kwr-chip--warn' : 'kwr-chip--ok') }, session.live ? t('sessions.live') : t('sessions.ended')),
          session.createdAt && h('span', { className: 'kwr-muted' }, formatWhen(session.createdAt))),
        session.cwd && h('div', { className: 'kwr-detail-row' }, h('span', { className: 'kwr-muted' }, `${t('sessions.cwd')}: ${session.cwd}`)),
        session.parentSession && h('div', { className: 'kwr-detail-row' }, h('span', { className: 'kwr-muted' }, `parent: ${session.parentSession}`)),
        h('div', { className: 'kwr-detail-row' },
          h('button', {
            type: 'button',
            className: 'kwr-btn kwr-btn--primary',
            disabled: busy || session.live,
            title: session.live ? t('sessions.live') : '',
            onClick: () => run(() => remote('sessionExport', { options: { rootSessionId: session.sessionId } }), t('sessions.exported')).then((value) => { if (value) onChanged?.(); return value }),
          }, t('sessions.export'))))
    }

    function GroupDetail({ group, members, groups, shares, busy, run, onAdded }) {
      const [title, setTitle] = useState(group.title || '')
      const [candidate, setCandidate] = useState(null)
      const [candidateError, setCandidateError] = useState(null)
      const [adding, setAdding] = useState(false)
      const [confirmDelete, setConfirmDelete] = useState(false)
      useEffect(() => {
        setTitle(group.title || '')
        setCandidate(null)
        setCandidateError(null)
        setAdding(false)
        setConfirmDelete(false)
      }, [group.id])
      const parentId = group.parentId || null
      const siblings = groups.filter((entry) => (entry.parentId || null) === parentId)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.title).localeCompare(String(b.title)) || String(a.id).localeCompare(String(b.id)))
      const position = siblings.findIndex((entry) => entry.id === group.id)
      const moveBy = (delta) => {
        if (position < 0) return
        if (delta < 0) {
          const previous = siblings[position - 1]
          if (!previous) return
          run(() => remote('moveGroup', { options: { groupId: group.id, parentId, beforeId: previous.id } }), t('group.moved'))
        } else {
          const nextAnchor = siblings[position + 2]
          if (position >= siblings.length - 1) return
          run(() => remote('moveGroup', { options: { groupId: group.id, parentId, beforeId: nextAnchor ? nextAnchor.id : null } }), t('group.moved'))
        }
      }
      const parents = flattenLogicalGroups(groups, { excludeSubtreeOf: group.id })
      const children = groups.filter((entry) => entry.parentId === group.id)
      const palette = ['#6e56cf', '#0090ff', '#12a594', '#46a758', '#d29922', '#e5484d', '#8e4ec6']
      return h('div', null,
        h('h3', null, `${t('detail.title.group')} · ${group.title}`),
        h('div', { className: 'kwr-detail-row' },
          group.color && h('span', { className: 'kwr-dot', style: { background: group.color }, 'aria-hidden': true }),
          h('span', { className: 'kwr-muted' }, group.id)),
        h('div', { className: 'kwr-detail-row' },
          h('input', { className: 'kwr-input', value: title, 'aria-label': t('group.rename'), onChange: (event) => setTitle(event.target.value) }),
          h('button', { type: 'button', className: 'kwr-btn', disabled: busy || title.trim() === '' || title.trim() === group.title, onClick: () => run(() => remote('saveGroup', { options: { groupId: group.id, patch: { title: title.trim() } } }), t('common.saved')) }, t('group.rename')),
          h('button', { type: 'button', className: 'kwr-btn', disabled: busy || position <= 0, onClick: () => moveBy(-1) }, `↑ ${t('group.orderUp')}`),
          h('button', { type: 'button', className: 'kwr-btn', disabled: busy || position < 0 || position >= siblings.length - 1, onClick: () => moveBy(1) }, `↓ ${t('group.orderDown')}`),
          h('button', { type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => setAdding((value) => !value) }, t('group.addSub')),
          h('button', { type: 'button', className: 'kwr-btn kwr-btn--danger', disabled: busy, onClick: () => setConfirmDelete(true) }, t('group.delete'))),
        adding && h(InlineInput, {
          key: 'add-child-' + group.id, initial: '', placeholder: t('group.childName'), label: t('group.childName'), busy,
          onSubmit: (name) => run(() => remote('saveGroup', { options: { title: name, parentId: group.id } }), t('group.childCreated')).then((value) => {
            if (value) {
              setAdding(false)
              if (typeof onAdded === 'function') onAdded(group.id)
            }
          }),
          onCancel: () => setAdding(false),
        }),
        h('div', { className: 'kwr-detail-row' },
          h('span', { className: 'kwr-muted' }, t('group.moveTitle')),
          h('select', {
            className: 'kwr-select', value: parentId || '', 'aria-label': t('group.moveTitle'), disabled: busy,
            onChange: (event) => run(() => remote('moveGroup', { options: { groupId: group.id, parentId: event.target.value || null, beforeId: null } }), t('group.moved')),
          }, [
            h('option', { key: '__root__', value: '' }, t('group.moveRoot')),
            ...parents.map((entry) => h('option', { key: entry.id, value: entry.id }, `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.title}`)),
          ])),
        h('div', { className: 'kwr-detail-row' },
          h('span', { className: 'kwr-muted' }, t('group.color')),
          palette.map((color) => h('button', {
            key: color,
            type: 'button',
            title: color,
            'aria-label': `${t('group.color')} ${color}`,
            disabled: busy,
            onClick: () => run(() => remote('saveGroup', { options: { groupId: group.id, patch: { color } } }), t('common.saved')),
            style: {
              width: 20, height: 20, borderRadius: '50%', cursor: 'pointer', background: color,
              border: group.color === color ? '2px solid var(--dsw-alias-label-primary,#e6e8ea)' : '1px solid transparent',
            },
          }))),
        children.length > 0 && h('div', { className: 'kwr-muted' }, `↳ ${children.map((child) => child.title).join(' · ')}`),
        members.length === 0 && h('div', { className: 'kwr-muted' }, t('group.empty')),
        members.map((workspace) => h('div', { className: 'kwr-detail-row', key: workspace.id },
          h('span', null, workspace.title || workspace.path),
          h('select', {
            className: 'kwr-select',
            value: workspace.group || '',
            'aria-label': t('group.moveTo'),
            disabled: busy,
            onChange: (event) => {
              const kind = workspace.shareId ? 'share' : 'workspace'
              const key = workspace.shareId || workspace.id
              run(() => remote('assignGroup', { options: { kind, key, groupId: event.target.value || null } }), t('common.updated'))
            },
          },
            h('option', { value: '' }, t('group.none')),
            flattenLogicalGroups(groups).map((entry) => h('option', { key: entry.id, value: entry.id }, `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.title}`))),
          workspace.shareId && h('span', { className: 'kwr-badge' }, t('tree.register')))),
        h('div', { className: 'kwr-detail-row', style: { marginTop: 12 } },
          h('button', {
            type: 'button',
            className: 'kwr-btn kwr-btn--primary',
            disabled: busy,
            onClick: () => {
              setCandidateError(null)
              remote('groupShareCandidate', { groupId: group.id }).then((result) => {
                if (result && result.ok) setCandidate(result)
                else {
                  setCandidate(null)
                  setCandidateError(result?.error || t('error.generic'))
                }
              }).catch((error) => setCandidateError(describeError(error)))
            },
          }, t('group.share'))),
        candidateError && h('div', { className: 'kwr-muted', style: { color: 'var(--dsw-alias-state-error-primary,#e5484d)' } }, candidateError),
        candidate && h('div', { className: 'kwr-banner' },
          h('div', { className: 'kwr-detail-row' }, h('strong', null, t('group.shareCandidate')), h('span', { className: 'kwr-muted' }, candidate.candidate)),
          candidate.overlapsExisting && h('div', { className: 'kwr-banner' }, t('group.registerOverlap')),
          h('div', { className: 'kwr-detail-row' },
            h('button', { type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy || candidate.overlapsExisting, onClick: () => run(() => remote('createShare', { options: { rootPath: candidate.candidate, title: group.title, groupId: group.id } }), t('sidebar.shareRegistered')).then((value) => { if (value) setCandidate(null) }) }, t('group.shareConfirm')),
            h('button', { type: 'button', className: 'kwr-btn', onClick: () => setCandidate(null) }, t('common.cancel')))),
        confirmDelete && h(ModalDialog, { title: `${t('group.delete')} · ${group.title}`, onClose: () => { if (!busy) setConfirmDelete(false) } }, [
          h('h4', { key: 'title' }, `${t('group.delete')} · ${group.title}`),
          h('p', { key: 'text' }, t('group.deleteDetail')),
          h('div', { key: 'actions', className: 'kwr-sb-modal-actions' }, [
            h('button', { key: 'cancel', type: 'button', className: 'kwr-btn', disabled: busy, onClick: () => setConfirmDelete(false) }, t('common.cancel')),
            h('button', { key: 'ok', type: 'button', className: 'kwr-btn kwr-btn--danger', disabled: busy, onClick: () => run(() => remote('removeGroup', { groupId: group.id }), t('common.removed')).then((value) => { if (value) setConfirmDelete(false) }) }, t('group.delete')),
          ]),
        ]))
    }

    function PeerMappingPanel({ peer, busy, run }) {
      const [data, setData] = useState(null)
      const [choices, setChoices] = useState({})
      const [workspaceChoices, setWorkspaceChoices] = useState({})
      const load = useCallback(() => remote('mappingsProfiles').then((value) => { if (value && value.ok !== false) setData(value) }).catch(() => {}), [])
      useEffect(() => { load() }, [load, peer.peerId])
      const info = data?.peers?.find((entry) => entry.peerId === peer.peerId)
      if (!info) return null
      const local = data.local || { groups: [], workspaces: [] }
      const saveGroup = (groupId, localGroupId, aliasMode, createTitle) => run(() => remote('savePeerMapping', {
        options: { peerId: peer.peerId, group: { remoteGroupId: groupId, localGroupId: localGroupId === '__new__' ? undefined : localGroupId || undefined, createTitle: localGroupId === '__new__' ? createTitle : undefined, aliasMode } },
      }), t('common.saved')).then((value) => { if (value) { setChoices((current) => { const next = { ...current }; delete next[groupId]; return next }); if (value.peers) setData(value); else load() } })
      const mapWorkspace = (offer, localWorkspaceId, localGroupId) => run(() => remote('savePeerMapping', {
        options: { peerId: peer.peerId, share: { remoteShareId: offer.shareId, status: 'linked', localWorkspaceId, localGroupId: localGroupId || undefined, relativeDir: offer.relativeDir, leafName: offer.leafName, title: offer.displayTitle } },
      }), t('common.saved')).then((value) => { if (value) { setWorkspaceChoices((current) => { const next = { ...current }; delete next[offer.shareId]; return next }); if (value.peers) setData(value); else load() } })
      const ignore = (offer) => run(() => remote('savePeerMapping', { options: { peerId: peer.peerId, share: { remoteShareId: offer.shareId, status: 'ignored' } } }), t('common.removed')).then((value) => { if (value) { if (value.peers) setData(value); else load() } })
      const groupTitle = (id) => info.offer.groups?.find((group) => group.id === id)?.title || id
      return h('div', { className: 'kwr-banner', style: { marginTop: 12 } }, [
        h('h4', { key: 'title' }, `${t('mapping.title')} · ${peer.label || peer.peerId}`),
        h('div', { key: 'hint', className: 'kwr-muted' }, t('mapping.noLeak')),
        h('div', { key: 'gh', className: 'kwr-muted' }, t('mapping.groups')),
        ...(info.offer.groups ?? []).map((group) => {
          const saved = info.profile?.groups?.[group.id] ?? {}
          const choice = choices[group.id] ?? saved.localGroupId ?? ''
          const mode = saved.aliasMode ?? 'local'
          return h('div', { key: 'g:' + group.id, className: 'kwr-detail-row', style: { flexWrap: 'wrap' } }, [
            h('strong', { key: 'remote', title: group.id }, cleanTitle(group.title) || group.id),
            h('select', {
              key: 'target', className: 'kwr-select', value: choice, disabled: busy,
              'aria-label': `${group.title} → local group`,
              onChange: (event) => setChoices((current) => ({ ...current, [group.id]: event.target.value })),
            }, [
              h('option', { key: 'none', value: '' }, '—'),
              h('option', { key: 'new', value: '__new__' }, `${t('mapping.newGroup')}: ${group.title}`),
              ...local.groups.map((entry) => h('option', { key: entry.id, value: entry.id }, entry.title)),
            ]),
            h('select', {
              key: 'alias', className: 'kwr-select', value: mode, disabled: busy, 'aria-label': 'alias mode',
              onChange: (event) => { const next = event.target.value; if (choice) saveGroup(group.id, choice, next, group.title) },
            }, [
              h('option', { key: 'local', value: 'local' }, t('mapping.groupNameLocal')),
              h('option', { key: 'remote', value: 'remote' }, t('mapping.groupNameRemote')),
            ]),
            h('button', {
              key: 'save', type: 'button', className: 'kwr-btn', disabled: busy || !choice,
              onClick: () => saveGroup(group.id, choice, mode, group.title),
            }, t('common.save')),
          ])
        }),
        h('div', { key: 'wh', className: 'kwr-muted', style: { marginTop: 6 } }, t('mapping.workspaces')),
        ...(info.offer.workspaces ?? []).map((offer) => {
          const saved = info.profile?.shares?.[offer.shareId] ?? {}
          const choice = workspaceChoices[offer.shareId] ?? saved.localWorkspaceId ?? ''
          const status = saved.status ?? 'pending'
          return h('div', { key: 'w:' + offer.shareId, className: 'kwr-detail-row', style: { flexWrap: 'wrap' } }, [
            h('span', { key: 'name', title: offer.shareId }, `${offer.displayTitle} (${offer.leafName})`),
            h('span', { key: 'relative', className: 'kwr-muted' }, `${t('mapping.relative')}: ${offer.relativeDir || '.'}`),
            h('span', { key: 'leaf', className: 'kwr-muted' }, `${t('mapping.leaf')}: ${offer.leafName}`),
            h('span', { key: 'state', className: 'kwr-chip' + (status === 'linked' ? ' kwr-chip--ok' : '') }, t(status === 'linked' ? 'mapping.linked' : status === 'ignored' ? 'mapping.ignored' : 'mapping.pending')),
            h('select', {
              key: 'pick', className: 'kwr-select', value: choice, disabled: busy,
              'aria-label': `${offer.displayTitle}: ${t('mapping.pickWorkspace')}`,
              onChange: (event) => setWorkspaceChoices((current) => ({ ...current, [offer.shareId]: event.target.value })),
            }, [
              h('option', { key: 'none', value: '' }, t('mapping.pickWorkspace')),
              ...local.workspaces.map((entry) => h('option', { key: entry.id, value: entry.id }, `${entry.title} — ${entry.path}`)),
            ]),
            h('button', {
              key: 'map', type: 'button', className: 'kwr-btn kwr-btn--primary', disabled: busy || !choice,
              onClick: () => mapWorkspace(offer, choice, saved.localGroupId || info.profile?.groups?.[offer.groupId]?.localGroupId || null),
            }, status === 'ignored' ? t('panel.restore') : t('mapping.map')),
            h('button', { key: 'ignore', type: 'button', className: 'kwr-btn', disabled: busy || status === 'ignored', onClick: () => ignore(offer) }, t('mapping.ignore')),
          ])
        }),
        (info.offer.groups?.length ?? 0) + (info.offer.workspaces?.length ?? 0) === 0 && h('div', { key: 'none', className: 'kwr-muted' }, t('mapping.none')),
      ])
    }

    function PeerDetail({ peer, busy, run }) {
      const [label, setLabel] = useState(peer.label || '')
      useEffect(() => setLabel(peer.label || ''), [peer.peerId])
      const meta = peer.meta
      const toneText = meta && meta.error ? `${t('peer.degraded')}: ${meta.error}` : meta && meta.at ? `${t('peer.online')} · ${formatWhen(meta.at)}` : t('peer.offline')
      return h('div', null,
        h('h3', null, `${t('detail.title.peer')} · ${peer.label || peer.peerId}`),
        h('div', { className: 'kwr-detail-row' },
          h('span', { className: 'kwr-muted' }, toneText)),
        h('div', { className: 'kwr-detail-row' },
          h('span', { className: 'kwr-badge' }, t('peer.kind.' + peer.kind) || peer.kind),
          peer.address && h('span', { className: 'kwr-muted', title: peer.address }, peer.address),
          peer.hasToken && h('span', { className: 'kwr-badge' }, t('peer.tokenOk'))),
        h('div', { className: 'kwr-detail-row' },
          h('input', { className: 'kwr-input', value: label, 'aria-label': t('detail.label'), onChange: (event) => setLabel(event.target.value) }),
          h('button', {
            type: 'button',
            className: 'kwr-btn',
            disabled: busy || label.trim() === '' || label.trim() === peer.label,
            onClick: () => run(() => remote('savePeer', { peer: { peerId: peer.peerId, kind: peer.kind, label: label.trim() } }), t('common.saved')),
          }, t('common.save'))),
        h('div', { className: 'kwr-detail-row' },
          Switch({
            on: peer.enabled !== false,
            disabled: busy,
            onToggle: (next) => run(() => remote('savePeer', { peer: { peerId: peer.peerId, kind: peer.kind, enabled: next } }), t('common.updated')),
            label: t('peer.toggle'),
          }),
          h('button', {
            type: 'button',
            className: 'kwr-btn kwr-btn--danger',
            disabled: busy,
            onClick: () => { if (window.confirm(t('peer.removeConfirm'))) run(() => remote('removePeer', { peerId: peer.peerId }), t('common.removed')) },
          }, t('peer.remove'))),
        h(PeerMappingPanel, { key: 'mapping-' + peer.peerId, peer, busy, run }))
    }

    return {
      inject: ['slots', 'connection', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'remote', 'remote:desktopFiles'],
      apply(ctx) {
        const connection = ctx.connection
        rpcCall = connection && connection.rpc && typeof connection.rpc.call === 'function'
          ? (channel, endpoint, payload) => connection.rpc.call(channel, endpoint, payload)
          : null
        const service = (key) => {
          try {
            return ctx[key] || (typeof ctx.get === 'function' ? ctx.get(key) : null) || null
          } catch {
            return null
          }
        }
        const sessionsService = service('sessions')
        const workspacesService = service('workspaces')
        const uiWorkspaceService = service('uiWorkspace')
        const desktopFilesService = (ctx.remote && ctx.remote.desktopFiles) || service('remote:desktopFiles') || null
        const sessionStatusService = service('uiSession:sessionStatus') || null
        const relayStore = createRelayTreeStore()

        const locale = ctx.locale
        if (locale && typeof locale.register === 'function' && typeof ctx.effect === 'function') {
          ctx.effect(() => locale.register(NS, { zh: ZH, en: EN }), '@local/kyoki-workstation-relay: locale')
        }
        if (locale && typeof locale.bind === 'function') {
          const bound = locale.bind(NS)
          t = (key, params) => {
            try {
              return bound(key, params)
            } catch {
              return key
            }
          }
        }

        let sidebarEnabled = readSidebarPref()
        let sidebarController = null
        const prefListeners = new Set()
        const notifyPref = () => {
          for (const listener of [...prefListeners]) {
            try { listener(sidebarEnabled) } catch { /* a closed panel must not block the toggle */ }
          }
        }
        const release = (handle) => {
          if (typeof handle === 'function') handle()
          else if (handle && typeof handle.dispose === 'function') handle.dispose()
        }
        function unmountSidebar() {
          if (!sidebarController) return
          const handle = sidebarController
          sidebarController = null
          try { release(handle) } catch (error) {
            try { console.warn('kyoki-workstation-relay: failed to unmount grouped sidebar', error) } catch { /* logging is best effort */ }
          }
        }
        function fallbackToNative(error) {
          try { console.error('kyoki-workstation-relay: falling back to the native sidebar', error) } catch { /* logging is best effort */ }
          if (!sidebarEnabled) return
          sidebarEnabled = false
          unmountSidebar()
          notifyPref()
        }
        function mountSidebar() {
          if (sidebarController || !sidebarEnabled) return
          try {
            const controller = ctx.slots.inject('sidebar.workspaces', () => {
              try {
                return ctx.slots.register({
                  name: 'sidebar.workspaces', id: 'kyoki-workspace-sidebar', priority: -10,
                }, (slotProps) => h(SidebarBoundary, {
                  onError: (error) => fallbackToNative(error),
                }, h(WorkspaceSidebarSlot, {
                  ...slotProps, relayStore, sessionsService, workspacesService, uiWorkspaceService, desktopFilesService, sessionStatusService,
                  onUseNative: () => sidebarPref.set(false),
                })))
              } catch (error) {
                try { console.warn('kyoki-workstation-relay: could not claim the grouped sidebar; the native one stays active', error) } catch { /* logging is best effort */ }
                return () => {}
              }
            })
            sidebarController = controller || null
          } catch (error) {
            sidebarController = null
            try { console.warn('kyoki-workstation-relay: could not install the grouped sidebar; the native one stays active', error) } catch { /* logging is best effort */ }
          }
        }
        const sidebarPref = {
          get: () => sidebarEnabled,
          subscribe: (listener) => {
            prefListeners.add(listener)
            return () => prefListeners.delete(listener)
          },
          set: (next) => {
            const value = Boolean(next)
            if (value === sidebarEnabled) return
            sidebarEnabled = value
            writeSidebarPref(value)
            if (value) mountSidebar()
            else unmountSidebar()
            notifyPref()
          },
        }

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 60, label: () => t('panel.title'), locale: NS },
          (props) => h(SidebarIcon, props)))
        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID, locale: NS, order: 60 },
          () => h(PanelBoundary, null, h(RelayPanel, { store: relayStore, sidebarPref, sessionsService, workspacesService }))))
        if (sidebarEnabled) mountSidebar()
      },
      __test: {
        buildWorkspaceSidebarModel,
        filterWorkspaceSidebarModel,
        placePopupMenu,
        createRelayTreeStore,
        sessionTitleOf,
        sessionTooltipOf,
        shortIdOf,
        goalProgressOf,
        isWorkspaceArchiveActiveError,
        syncOutcomeNotice,
        workspaceGroupTarget,
        isWorkspaceExpanded,
        recencyTier,
        rankRecencyTiers,
        currentSessionWorkspaceId,
        flattenLogicalGroups,
        flattenWorkspaceNodes,
        sessionMenuModel,
        normalizeWorkspacePath,
        workspaceParentPath,
        nearestRegisteredWorkspaceAncestor,
        normalizeSidebarView,
        buildSidebarViewModel,
        resolveDragDrop,
        parseTimestamp,
        clearWorkspaceExpandedTrue,
        readCollapsedSet,
        readOverflowExpandedSet,
        WorkspaceSidebarSlot,
        SidebarBoundary,
      },
    }
  },
})
