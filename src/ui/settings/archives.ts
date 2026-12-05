import {
  type ArchiveService,
  defaultServices,
  getServices,
  updateServices,
  validService,
} from '../../core/archives.ts';
import { h } from '../../core/dom.ts';

const same = (a: readonly ArchiveService[], b: readonly ArchiveService[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** `list` with the service at `from` moved to `to`; unchanged when either is off the list. */
function moved<T>(list: readonly T[], from: number, to: number): readonly T[] {
  const item = list[from];
  if (item === undefined || to < 0 || to >= list.length) return list;
  const next = list.filter((_, i) => i !== from);
  next.splice(to, 0, item);
  return next;
}

/** A service's two inputs. `key` names them, so the view can refocus one after it redraws. */
function fields(key: string, service?: ArchiveService) {
  const name = h('input', {
    type: 'text',
    class: 'service-name',
    'data-key': `service|${key}|name`,
    placeholder: 'Name',
    'aria-label': 'Name',
    maxlength: 40,
    value: service?.name,
  });
  const url = h('input', {
    type: 'text',
    class: 'service-url',
    'data-key': `service|${key}|url`,
    placeholder: 'https://example.com/{url}',
    'aria-label': 'Address, with {url} where the link goes',
    spellcheck: 'false',
    value: service?.url,
  });
  /** The service as typed, when it can be saved; otherwise the address is marked. */
  const read = () => {
    const valid = validService(name.value, url.value);
    url.setAttribute('aria-invalid', String(!valid && url.value !== ''));
    return valid;
  };
  return { name, url, read };
}

/**
 * The services "View Archived" opens, under Archived links on the Links and sharing page: edit one in place,
 * reorder, remove, or add another. With one service the link opens it directly; with more it
 * opens a menu in this order.
 */
export function archiveServices(): HTMLElement {
  const services = getServices();
  const rows = h(
    'div',
    { class: 'services', hidden: services.length === 0 },
    ...services.map((service, i) => {
      const { name, url, read } = fields(String(i), service);
      const save = () => {
        const valid = read();
        if (valid) updateServices((list) => list.map((old, at) => (at === i ? valid : old)));
      };
      name.addEventListener('change', save);
      url.addEventListener('change', save);
      const button = (label: string, text: string, disabled: boolean, onclick: () => void) =>
        h(
          'button',
          {
            type: 'button',
            class: 'remove',
            'aria-label': label,
            title: label,
            disabled,
            onclick,
          },
          text,
        );
      return h(
        'div',
        { class: 'service' },
        name,
        url,
        button(`Move ${service.name} up`, '↑', i === 0, () =>
          updateServices((list) => moved(list, i, i - 1)),
        ),
        button(`Move ${service.name} down`, '↓', i === services.length - 1, () =>
          updateServices((list) => moved(list, i, i + 1)),
        ),
        button(`Remove ${service.name}`, '✕', false, () =>
          updateServices((list) => list.filter((_, at) => at !== i)),
        ),
      );
    }),
  );
  const restore = h(
    'button',
    {
      type: 'button',
      class: 'link',
      hidden: same(services, defaultServices),
      onclick: () => updateServices(() => defaultServices),
    },
    'Restore the defaults',
  );

  const added = fields('new');
  const add = h('form', { class: 'service' }, added.name, added.url);
  add.append(h('button', { type: 'submit', class: 'link' }, 'Add'));
  add.addEventListener('submit', (event) => {
    event.preventDefault();
    const valid = added.read();
    if (!valid) return;
    updateServices((list) => [...list, valid]);
    added.name.value = '';
    added.url.value = '';
  });

  return h(
    'div',
    { class: 'row sub stacked' },
    h(
      'div',
      { class: 'text' },
      h('div', { class: 'lbl' }, 'Services'),
      h(
        'div',
        { class: 'desc' },
        'Where “View Archived” opens a link. Add any service by its address, with {url} where the link goes (or {url_encoded} for one that takes it as a parameter). With more than one, the link opens a menu in this order.',
      ),
    ),
    rows,
    add,
    restore,
  );
}
