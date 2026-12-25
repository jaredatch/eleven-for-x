import { h, svg } from '../../core/dom.ts';
import {
  getMenus,
  isCustom,
  type MenuId,
  menuRows,
  orderOf,
  updateMenus,
} from '../../core/menus.ts';

const GRIP =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';

/**
 * One of X's menus as the reader arranges it, on the Post menus page: every row Eleven knows,
 * in the reader's order. The row is an eye (shown or hidden); its handle drags it, or moves it
 * with the arrow keys. The view draws it again whenever the menus change, and puts the keyboard
 * back by `data-key`.
 */
export function menuEditor(menu: MenuId, vis: (hidden: boolean) => HTMLElement): HTMLElement {
  const list = h('div', { class: 'menu-rows' });
  const restore = h(
    'button',
    {
      type: 'button',
      class: 'link',
      onclick: () => updateMenus(({ [menu]: _, ...rest }) => rest),
    },
    'Restore X’s menu',
  );
  const byId = new Map(menuRows[menu].map((row) => [row.id, row]));
  const setOrder = (order: string[]) =>
    updateMenus((menus) => ({ ...menus, [menu]: { ...menus[menu], order } }));

  {
    const prefs = getMenus()[menu];
    const order = orderOf(menu, prefs);
    const hidden = new Set(prefs?.hidden ?? []);
    list.replaceChildren(
      ...order.map((id, i) => {
        const info = byId.get(id);
        const label = info?.label ?? id;
        const off = hidden.has(id);
        const grip = h(
          'button',
          {
            type: 'button',
            class: 'grip',
            'aria-label': `Move ${label}. Drag, or use the up and down arrow keys.`,
            title: 'Drag to reorder',
            'data-key': `menu|${menu}|grip|${id}`,
          },
          svg(GRIP),
        );
        const item = h(
          'div',
          { class: 'menu-row', 'data-id': id },
          grip,
          h(
            'button',
            {
              type: 'button',
              class: 'row eye',
              'aria-pressed': String(off),
              'aria-label': `Hide ${label}`,
              'data-key': `menu|${menu}|${id}`,
              onclick: () =>
                updateMenus((menus) => {
                  const now = new Set(menus[menu]?.hidden ?? []);
                  if (!now.delete(id)) now.add(id);
                  return { ...menus, [menu]: { ...menus[menu], hidden: [...now] } };
                }),
            },
            h(
              'span',
              { class: 'text' },
              h('span', { class: 'lbl' }, label),
              info?.note && h('span', { class: 'desc' }, info.note),
            ),
            vis(off),
          ),
        );

        grip.addEventListener('keydown', (event) => {
          const to = event.key === 'ArrowUp' ? i - 1 : event.key === 'ArrowDown' ? i + 1 : -1;
          if (to < 0 || to >= order.length) return;
          event.preventDefault();
          const next = order.filter((other) => other !== id);
          next.splice(to, 0, id);
          setOrder(next);
        });

        // Dragged by hand: the row follows the pointer through the list, and the new order is
        // saved when it is let go.
        grip.addEventListener('pointerdown', (down) => {
          if (down.button !== 0) return;
          down.preventDefault();
          item.classList.add('dragging');
          const move = (event: PointerEvent) => {
            const before = [...list.children].find((other) => {
              if (other === item) return false;
              const box = other.getBoundingClientRect();
              return event.clientY < box.top + box.height / 2;
            });
            if ((before ?? null) !== item.nextElementSibling)
              list.insertBefore(item, before ?? null);
          };
          const drop = () => {
            document.removeEventListener('pointermove', move);
            document.removeEventListener('pointerup', drop);
            document.removeEventListener('pointercancel', drop);
            item.classList.remove('dragging');
            const next = [...list.children].map((el) => el.getAttribute('data-id') ?? '');
            if (next.join() !== order.join()) setOrder(next);
          };
          document.addEventListener('pointermove', move);
          document.addEventListener('pointerup', drop);
          document.addEventListener('pointercancel', drop);
        });
        return item;
      }),
    );
  }

  return h(
    'div',
    { class: 'menu-editor' },
    list,
    isCustom(getMenus()[menu]) && h('div', { class: 'more' }, restore),
  );
}
