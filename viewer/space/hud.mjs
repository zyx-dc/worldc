// 左下角那两行字。纯展示，不持有任何 3D 状态。
export function createHud({ camera, panels, metaById, getFreshLeft = () => 0 }) {
  const regionName = document.getElementById('regionName');
  const regionMeta = document.getElementById('regionMeta');

  /** 显示离相机最近那块画框所属的展区 */
  function update() {
    let best = null, bestD = Infinity;
    for (const p of panels) {
      const d = p.center.distanceToSquared(camera.position);
      if (d < bestD) { bestD = d; best = p; }
    }
    if (!best) return;

    const info = metaById.get(best.id) || {};
    regionName.textContent = best.region || '星海';

    const left = getFreshLeft();
    regionMeta.textContent =
      `${info.year ?? ''}　${panels.length} 件${left ? `　·　${left} 处待点亮` : ''}`;
  }

  return { update };
}
