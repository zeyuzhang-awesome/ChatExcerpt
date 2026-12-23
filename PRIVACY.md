# ChatExcerpt · Privacy and permissions / 隐私与权限

Applies to v0.5.0. 适用于 v0.5.0。

## What stays on your device

The extension uses local browser storage for excerpts, annotations, tags, folders, notes and preferences. A saved excerpt can include formatted content, image URLs, the source title and URL, identifiers and text positions for jumping back, and up to 600 characters on each side. Combined notes keep snapshots even after the original excerpt is deleted.

The content script observes changes on supported chat pages. It checks selections and reads rendered answers to restore highlights, count saved passages and locate a requested quote. Only saving creates a new excerpt. There is no separate developer server, analytics service or automatic history crawl.

## What can leave your device

Opening a source loads the chat through the browser. Displaying or exporting remote images can contact their hosts. Offline image caching requests permission for the corresponding origins and fetches images without credentials. Copying puts text on the clipboard. The extension does not submit it to a chat. Backups are plain JSON and include the entire library regardless of filters. Treat them as private.

ChatExcerpt checks matching ChatGPT tab URLs to reuse the current chat or open the source. Exports use normal browser downloads.

回跳时通过已授权的站点权限识别 ChatGPT 页面。导出使用浏览器的普通下载功能。无需申请读取全部标签页信息或管理下载的权限。

## 权限逐项说明 / Permission guide

| 权限 / Permission | 用途 / Use |
| --- | --- |
| `storage` | 在当前浏览器配置中读写摘录、组合笔记和偏好。Local library and settings. |
| `unlimitedStorage` | 给富文本、组合笔记快照和离线图片留出空间。Room for rich content and cached images. |
| `sidePanel` | 打开浏览器侧栏，搜索和整理笔记。Opens the notebook sidebar. |
| `https://chatgpt.com/*`, `https://*.chatgpt.com/*`, `https://chat.openai.com/*` | 在匹配页面检查选区、观察页面更新、读取已加载回答以恢复高亮、计数和回跳。Reads rendered replies for selection, highlighting and navigation. |
| 可选 / Optional `https://*/*` | 「离线图片」按图片来源网站申请权限。拒绝后仍可保存文字。Requests image host access for offline caching. Text excerpts still work if declined. |

## 保存、分享与删除

点击保存时，摘录会随格式、图片地址、对话标题、网址、定位信息和原句前后各最多约 600 个字符一起保存在本机。恢复标记和跳回原句时，插件也会检查当前页面中的回答。插件没有独立服务器、统计服务或自动遍历聊天记录的功能。

打开来源会访问原聊天网站。查看带远程图片的摘录或导出文件可能使浏览器向图片网站发出请求。主动缓存图片时不携带登录凭据。「复制给GPT」只复制到剪贴板，是否粘贴和发送由你决定。

JSON 备份是明文文件，包含全部摘录、组合笔记和偏好，即使侧栏已筛选也一样。分享导出文件前请检查正文、批注、前后文和来源链接。删除原摘录不会同步删除组合笔记里的快照，已导出的文件也需要单独管理。卸载扩展会清除浏览器内的本地数据，请先备份。

You can delete entries in the sidebar, remove snapshots from combined notes and manage downloaded files separately. Back up before uninstalling. [Chrome storage documentation](https://developer.chrome.com/docs/extensions/reference/api/storage)
