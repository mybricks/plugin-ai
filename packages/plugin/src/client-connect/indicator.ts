import { codexIcon } from './codex-icon';

export const BASE_AGENT_STYLE = {
  color: 'var(--mybricks-color-primary, #FA6400)',
  icon: undefined as string | undefined,
};

export const AGENT_STYLES: Record<string, typeof BASE_AGENT_STYLE> = {
  codex: {
    color: '#171717',
    icon: codexIcon,
  },
  workbuddy: {
    color: '#00b995',
    icon: 'https://assets.workbuddy.cn/web/workbuddy/912e10bd96577c137006eeccf4ada457631a46cf/assets/app-workbuddy-BMPxjibj.svg',
  },
};

/** Persistent connection indicator shared by the client transport and playground. */
export function createConnectionIndicator(onActivityChange?: (activity: string | undefined) => void) {
  let badge: HTMLDivElement | undefined;
  let badgeIcon: HTMLDivElement | undefined;
  let badgeLabel: HTMLDivElement | undefined;
  let badgeTail: HTMLSpanElement | undefined;
  let clientName = '本地 Agent';
  let activeLabel = '';
  let notice = '';
  let hovered = false;
  let visible = true;
  let activityTimer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const updateBadge = () => {
    if (!badge || !badgeIcon || !badgeLabel) return;
    const description = notice || `已连接 ${clientName}，${clientName} 可能会操作你的文件`;
    badge.setAttribute('aria-label', activeLabel || description);
    badgeLabel.firstChild!.textContent = activeLabel || description;
    badgeLabel.style.display = activeLabel || hovered ? 'block' : 'none';
    const agentStyle = AGENT_STYLES[clientName.toLowerCase()] ?? BASE_AGENT_STYLE;
    badgeIcon.style.boxShadow = activeLabel
      ? `0 0 0 4px color-mix(in srgb, ${agentStyle.color} 20%, transparent), 0 4px 14px color-mix(in srgb, ${agentStyle.color} 32%, transparent)`
      : '0 3px 12px rgba(25, 26, 35, .18)';
  };
  const hideBadge = () => {
    generation++;
    if (activityTimer) clearTimeout(activityTimer);
    activityTimer = undefined;
    activeLabel = '';
    onActivityChange?.(undefined);
    hovered = false;
    badge?.remove();
    badge = undefined;
    badgeIcon = undefined;
    badgeLabel = undefined;
    badgeTail = undefined;
  };
  const showBadge = () => {
    if (badge) return;
    const element = document.createElement('div');
    element.setAttribute('role', 'status');
    element.tabIndex = 0;
    Object.assign(element.style, {
      position: 'fixed', right: '20px', bottom: '20px', zIndex: '2147483647',
      width: '36px', height: '36px',
      font: '13px/1.4 -apple-system, BlinkMacSystemFont, sans-serif',
    });
    element.style.display = visible ? '' : 'none';
    const label = document.createElement('div');
    Object.assign(label.style, {
      position: 'absolute', right: '0', bottom: '46px',
      display: 'none', width: 'max-content', maxWidth: 'min(320px, calc(100vw - 90px))',
      boxSizing: 'border-box', padding: '8px 12px',
      color: 'var(--mybricks-text-color-primary, #191a23)', borderRadius: '14px 14px 5px 14px',
      boxShadow: '0 4px 16px rgba(25, 26, 35, .14)', overflowWrap: 'anywhere',
    });
    label.appendChild(document.createElement('span'));
    const tail = document.createElement('span');
    Object.assign(tail.style, {
      position: 'absolute', right: '12px', bottom: '-7px', width: '10px', height: '8px',
      clipPath: 'polygon(0 0, 100% 0, 100% 100%)',
      pointerEvents: 'none',
    });
    label.appendChild(tail);
    const icon = document.createElement('div');
    Object.assign(icon.style, {
      width: '36px', height: '36px', flex: 'none', borderRadius: '8px',
      display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: '600',
      transition: 'box-shadow .2s ease',
    });
    element.append(label, icon);
    element.addEventListener('mouseenter', () => { hovered = true; updateBadge(); });
    element.addEventListener('mouseleave', () => { hovered = false; updateBadge(); });
    element.addEventListener('focusin', () => { hovered = true; updateBadge(); });
    element.addEventListener('focusout', () => { hovered = false; updateBadge(); });
    document.body.appendChild(element);
    badge = element;
    badgeIcon = icon;
    badgeLabel = label;
    badgeTail = tail;
    updateClientName(clientName);
  };
  const updateClientName = (name: string) => {
    clientName = name;
    const agentStyle = AGENT_STYLES[name.toLowerCase()] ?? BASE_AGENT_STYLE;
    const bubbleColor = `color-mix(in srgb, ${agentStyle.color} 7%, white)`;
    if (badgeLabel) badgeLabel.style.background = bubbleColor;
    if (badgeTail) badgeTail.style.background = bubbleColor;
    if (badgeIcon) {
      badgeIcon.style.background = agentStyle.icon ? agentStyle.color : `linear-gradient(145deg, color-mix(in srgb, ${agentStyle.color} 78%, white), ${agentStyle.color})`;
      badgeIcon.replaceChildren();
      if (agentStyle.icon) {
        const image = document.createElement('img');
        image.src = agentStyle.icon;
        image.alt = '';
        Object.assign(image.style, { width: '100%', height: '100%', display: 'block', borderRadius: '8px' });
        badgeIcon.appendChild(image);
      } else {
        const namespace = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(namespace, 'svg');
        svg.setAttribute('viewBox', '0 0 36 36');
        svg.setAttribute('width', '36');
        svg.setAttribute('height', '36');
        svg.setAttribute('aria-hidden', 'true');
        const robot = document.createElementNS(namespace, 'g');
        robot.setAttribute('transform', 'translate(9 9) rotate(-28 18 18)');
        const face = document.createElementNS(namespace, 'rect');
        for (const [key, value] of Object.entries({
          x: '4', y: '6', width: '29', height: '25', rx: '10',
          fill: 'none', stroke: '#fff', 'stroke-width': '3.5',
        })) face.setAttribute(key, value);
        const eyes = document.createElementNS(namespace, 'path');
        for (const [key, value] of Object.entries({
          d: 'M13 16v3.5m10-3.5v3.5', fill: 'none', stroke: '#fff',
          'stroke-width': '3', 'stroke-linecap': 'round',
        })) eyes.setAttribute(key, value);
        robot.append(face, eyes);
        svg.appendChild(robot);
        badgeIcon.appendChild(svg);
      }
    }
    updateBadge();
  };
  const startActivity = (message: { type?: string; name?: string }) => {
    if (activityTimer) clearTimeout(activityTimer);
    activityTimer = undefined;
    const name = message.type === 'call' ? message.name : undefined;
    activeLabel = message.type === 'save' ? '正在保存项目'
      : ['read_file', 'grep_search', 'glob_search'].includes(name ?? '')
      ? '正在查找信息'
      : ['write_file', 'multi_write', 'edit_file', 'multi_edit', 'delete_file'].includes(name ?? '')
        ? '正在操作文件'
        : '正在使用设计器';
    onActivityChange?.(activeLabel);
    updateBadge();
    const started = Date.now();
    const currentGeneration = generation;
    return () => {
      if (currentGeneration !== generation) return;
      if (activityTimer) clearTimeout(activityTimer);
      activityTimer = setTimeout(() => { activeLabel = ''; activityTimer = undefined; onActivityChange?.(undefined); updateBadge(); }, Math.max(0, 700 - (Date.now() - started)));
    };
  };
  const setVisible = (value: boolean) => { visible = value; if (badge) badge.style.display = value ? '' : 'none'; };
  const setNotice = (value: string) => { notice = value; updateBadge(); };
  return { show: showBadge, hide: hideBadge, setVisible, setNotice, setClientName: updateClientName, startActivity };
}
