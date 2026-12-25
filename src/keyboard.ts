/**
 * 软键盘弹出时，iOS 和部分安卓浏览器只缩小可见区域，固定在底部的弹层和短提示会被键盘盖住，或与键盘之间露出空隙。
 * 把可见区域写成 CSS 变量，由 .sheet 和 .toast-region 使用：--visible 是可见高度，--covered 是页面底部被盖住的高度
 * （页面被推过头时为负）。页面随键盘一起缩小的环境里，--covered 是 0。
 */
export function watchKeyboard() {
  const viewport = window.visualViewport
  if (!viewport) return
  const { style } = document.documentElement
  // 铺满固定定位区域的隐藏元素，高度就是弹层所在区域的高度。iOS 版 Telegram 在键盘弹出约 0.4 秒后才把整个网页缩到键盘上方，
  // 这时可见高度没变，visualViewport 不发事件；不重新计算，弹层会被抬高两次。
  const area = document.createElement('div')
  area.className = 'fixed-area'
  document.body.append(area)
  const update = () => {
    // 双指放大也会缩小可见区域，与键盘无关。
    if (viewport.scale > 1.01) {
      style.removeProperty('--visible')
      style.removeProperty('--covered')
      return
    }
    style.setProperty('--visible', `${Math.round(viewport.height)}px`)
    style.setProperty('--covered', `${Math.round(area.offsetHeight - viewport.offsetTop - viewport.height)}px`)
  }
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
  new ResizeObserver(update).observe(area)
}
