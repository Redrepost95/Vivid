// Canvas Overlay for Vivid Collab Mode:
// renders 60fps interpolated colored peer mouse cursors with @handle tags,
// colored lasso selection polygons, and colored active text-box outlines.
import type { RemotePeerState } from "./collabSession";
import type { Layer } from "./layerStack";
import { layOutText } from "./textRender";

export interface CollabOverlayOptions {
  stage: HTMLElement;
  toScreen: (point: { x: number; y: number }) => { x: number; y: number };
  layers: () => Layer[];
  currentFrameId: () => string;
}

function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function createCollabOverlay({
  stage,
  toScreen,
  layers,
  currentFrameId,
}: CollabOverlayOptions) {
  const canvas = document.createElement("canvas");
  canvas.className = "collab-stage-overlay";
  stage.append(canvas);
  const ctx = canvas.getContext("2d")!;

  let lastPeers: RemotePeerState[] = [];

  const draw = (peers: RemotePeerState[] = lastPeers) => {
    lastPeers = peers;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(width * dpr);
    const ph = Math.round(height * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const frameNow = currentFrameId();
    const stackLayers = layers();

    for (const peer of peers) {
      const sameFrame = !frameNow || !peer.activeFrameId || peer.activeFrameId === frameNow;

      // 1. Colored Lasso Selection Outline (if peer has an active selection on the same frame)
      if (sameFrame && peer.lassoPoints.length >= 6) {
        ctx.save();
        ctx.beginPath();
        let moved = false;
        for (let i = 0; i + 1 < peer.lassoPoints.length; i += 2) {
          const lx = peer.lassoPoints[i];
          const ly = peer.lassoPoints[i + 1];
          if (!Number.isFinite(lx) || !Number.isFinite(ly)) {
            if (moved) ctx.closePath();
            moved = false;
            continue;
          }
          const sp = toScreen({ x: lx, y: ly });
          if (!moved) {
            ctx.moveTo(sp.x, sp.y);
            moved = true;
          } else {
            ctx.lineTo(sp.x, sp.y);
          }
        }
        if (moved) ctx.closePath();
        ctx.fillStyle = withAlpha(peer.cursorColor, 0.08);
        ctx.fill("evenodd");
        ctx.strokeStyle = peer.cursorColor;
        ctx.lineWidth = 1.75;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Colored Text Layer Editing Box (when collaborator has a text layer selected/editing)
      if (sameFrame && peer.editingTextLayerId) {
        const textLayer = stackLayers.find((l) => l.id === peer.editingTextLayerId && l.text);
        if (textLayer?.text) {
          const { box } = layOutText(textLayer.text);
          const p0 = toScreen({ x: box.x, y: box.y });
          const p1 = toScreen({ x: box.x + box.width, y: box.y });
          const p2 = toScreen({ x: box.x + box.width, y: box.y + box.height });
          const p3 = toScreen({ x: box.x, y: box.y + box.height });
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.lineTo(p3.x, p3.y);
          ctx.closePath();
          ctx.strokeStyle = peer.cursorColor;
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 3]);
          ctx.stroke();

          ctx.font = "600 11px 'Segoe UI', system-ui, sans-serif";
          const tagText = `@${peer.handle} · Text`;
          const tw = ctx.measureText(tagText).width + 10;
          ctx.fillStyle = peer.cursorColor;
          ctx.fillRect(p0.x, Math.max(2, p0.y - 18), tw, 16);
          ctx.fillStyle = "#fff";
          ctx.textBaseline = "middle";
          ctx.fillText(tagText, p0.x + 5, Math.max(10, p0.y - 10));
          ctx.restore();
        }
      }

      // 3. Colored Real-Time Peer Mouse / Stylus Cursor
      if (!peer.cursorVisible || peer.cursorX < 0 || peer.cursorY < 0) continue;
      const sp = toScreen({ x: peer.cursorX, y: peer.cursorY });
      if (sp.x < -60 || sp.y < -60 || sp.x > width + 60 || sp.y > height + 60) continue;

      ctx.save();
      ctx.globalAlpha = sameFrame ? 1 : 0.45;
      ctx.translate(sp.x, sp.y);

      // Crisp vector pointer cursor
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 15);
      ctx.lineTo(4.2, 11.4);
      ctx.lineTo(7.4, 17);
      ctx.lineTo(9.8, 15.8);
      ctx.lineTo(6.6, 10.2);
      ctx.lineTo(12, 10);
      ctx.closePath();
      ctx.fillStyle = peer.cursorColor;
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = "#111";
      ctx.stroke();

      // @handle badge beside cursor
      const label = `@${peer.handle}`;
      ctx.font = "600 11px 'Segoe UI', system-ui, sans-serif";
      const paddingX = 6;
      const badgeW = ctx.measureText(label).width + paddingX * 2;
      const bx = 12;
      const by = 14;
      ctx.fillStyle = peer.cursorColor;
      ctx.fillRect(bx, by, badgeW, 18);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, badgeW, 18);

      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(label, bx + paddingX, by + 9);
      ctx.restore();
    }
  };

  return {
    draw,
    dispose: () => canvas.remove(),
  };
}
