/**
 * 软键盘弹出时，iOS 和部分安卓浏览器只缩小可见区域，固定在底部的弹层和短提示会被键盘盖住，或与键盘之间露出空隙。
 * 把可见区域写成 CSS 变量，由 .sheet 和 .toast-region 使用：--visible 是可见高度，--covered 是页面底部被盖住的高度
 * （页面被推过头时为负）。页面随键盘一起缩小的环境里，--covered 一直是 0。
 */
export function watchKeyboard() {
  const viewport = window.visualViewport
  if (!viewport) return
  const { style } = document.documentElement
  const update = () => {
    // 双指放大也会缩小可见区域，与键盘无关。
    if (viewport.scale > 1.01) {
      style.removeProperty('--visible')
      style.removeProperty('--covered')
      return
    }
    style.setProperty('--visible', `${Math.round(viewport.height)}px`)
    style.setProperty('--covered', `${Math.round(window.innerHeight - viewport.offsetTop - viewport.height)}px`)
  }
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
}
