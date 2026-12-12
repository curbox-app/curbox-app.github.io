import type { Plugin } from 'vite';

/*
  Shared page chrome, injected at build (and dev) time.

  Every content page carries three markers instead of its own copy of the
  navigation:

    <!-- site:header -->       the sticky site header and mobile menu
    <!-- site:breadcrumbs -->  visible breadcrumbs, read from the page's
                               BreadcrumbList JSON-LD (or made from its <h1>)
    <!-- site:footer -->       the site footer with the full link map

  Editing the header or footer here changes all pages at once, and the
  breadcrumbs a visitor sees always match the ones search engines read.
*/

const ORIGIN = 'https://curbox.app';

type Crumb = { name: string; url: string };

const NAV: { label: string; href: string; section: string }[] = [
  { label: 'Features', href: '/features.html', section: 'features' },
  { label: 'Guides', href: '/guides/', section: 'guides' },
  { label: 'Learn', href: '/screen-addiction/', section: 'learn' },
  { label: 'Compare', href: '/comparison.html', section: 'compare' },
  { label: 'Docs', href: '/docs/', section: 'docs' },
  { label: 'Blog', href: '/blog/', section: 'blog' },
];

const FOOTER_COLUMNS: { title: string; links: [string, string][] }[] = [
  {
    title: 'Curbox',
    links: [
      ['Features', '/features.html'],
      ['Download', '/download.html'],
      ['Compare blockers', '/comparison.html'],
      ['Commitment Lock', '/anti-uninstall/'],
      ['Friend unlock', '/friend-unlock/'],
      ['About', '/about.html'],
      ['Donate', '/donate.html'],
    ],
  },
  {
    title: 'Guides',
    links: [
      ['Block Instagram Reels', '/block-instagram-reels/'],
      ['Block YouTube Shorts', '/block-youtube-shorts/'],
      ['Block websites', '/block-websites-on-android/'],
      ['Stop doomscrolling', '/stop-doomscrolling/'],
      ['App blocker for ADHD', '/app-blocker-for-adhd/'],
      ['Focus while studying', '/app-blocker-for-studying/'],
      ['All guides', '/guides/'],
    ],
  },
  {
    title: 'Learn',
    links: [
      ['Screen addiction', '/screen-addiction/'],
      ['Phone addiction test', '/screen-addiction/phone-addiction-test/'],
      ['How to reduce screen time', '/screen-addiction/how-to-reduce-screen-time/'],
      ['Digital detox', '/screen-addiction/digital-detox/'],
      ['Dopamine detox', '/screen-addiction/dopamine-detox/'],
      ['Help docs', '/docs/'],
      ['Blog', '/blog/'],
    ],
  },
  {
    title: 'Alternatives',
    links: [
      ['Opal', '/alternatives/opal/'],
      ['AppBlock', '/alternatives/appblock/'],
      ['one sec', '/alternatives/one-sec/'],
      ['StayFocused', '/alternatives/stay-focused/'],
      ['Digital Wellbeing', '/alternatives/digital-wellbeing/'],
      ['Forest', '/alternatives/forest/'],
      ['All alternatives', '/alternatives/'],
    ],
  },
  {
    title: 'Community',
    links: [
      ['GitHub', 'https://github.com/curbox-app/curbox-android'],
      ['Discord', 'https://discord.com/invite/Vs9mwUtuCN'],
      ['Telegram', 'https://t.me/curboxapp'],
      ['Instagram', 'https://www.instagram.com/curbox.app/'],
      ['Privacy policy', '/privacy.html'],
      ['Terms', '/terms.html'],
    ],
  },
];

export const LOGO_SVG =
  '<svg viewBox="373 173 334 734" aria-hidden="true" focusable="false"><path d="M406.667 745.923C406.667 915.79 673.333 915.79 673.333 745.923C673.333 576.09 406.667 508.157 406.667 321.292C406.667 168.458 673.333 168.458 673.333 321.292C673.333 508.157 406.667 576.093 406.667 745.96V745.923Z" fill="none" stroke="currentColor" stroke-width="66.6667" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* Decodes the few entities that appear in titles, so they are not escaped twice. */
const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

const isExternal = (href: string) => /^https?:\/\//.test(href);

const toPath = (url: string) => url.replace(ORIGIN, '') || '/';

/* Which top-level section a page belongs to, for the active nav item. */
function sectionOf(path: string, crumbs: Crumb[]): string {
  const parent = crumbs.length > 2 ? toPath(crumbs[1].url) : path;
  const p = parent || path;
  if (p.startsWith('/screen-addiction')) return 'learn';
  if (p.startsWith('/alternatives') || p.startsWith('/comparison')) return 'compare';
  if (p.startsWith('/guides')) return 'guides';
  if (p.startsWith('/features')) return 'features';
  return '';
}

function findBreadcrumbs(html: string): Crumb[] | null {
  const blocks = html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g);
  for (const [, body] of blocks) {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      continue;
    }
    const stack: unknown[] = [data];
    while (stack.length) {
      const node = stack.pop();
      if (Array.isArray(node)) {
        stack.push(...node);
      } else if (node && typeof node === 'object') {
        const obj = node as Record<string, unknown>;
        if (obj['@type'] === 'BreadcrumbList' && Array.isArray(obj.itemListElement)) {
          return (obj.itemListElement as Record<string, unknown>[])
            .slice()
            .sort((a, b) => Number(a.position) - Number(b.position))
            .map((item) => {
              const inner = item.item as Record<string, unknown> | string | undefined;
              const url = typeof inner === 'string' ? inner : String(inner?.['@id'] ?? '');
              return { name: String(item.name ?? (inner as Record<string, unknown>)?.name ?? ''), url };
            });
        }
        stack.push(...Object.values(obj));
      }
    }
  }
  return null;
}

/* For pages without a BreadcrumbList: Home > the page's own heading. */
function fallbackCrumbs(html: string, path: string): Crumb[] {
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? '';
  const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '';
  // "All Features: App Blocker..." reads better as "All Features".
  const fromTitle = decode(title.split(/\s+[·|]\s+/)[0].split(':')[0].trim());
  const fromH1 = decode(h1.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  const name = fromTitle && fromTitle.length <= 48 ? fromTitle : fromH1 || fromTitle;
  return [
    { name: 'Home', url: `${ORIGIN}/` },
    { name, url: `${ORIGIN}${path}` },
  ];
}

function renderHeader(section: string): string {
  const links = NAV.map(
    (n) =>
      `<li><a href="${n.href}"${n.section === section ? ' class="is-active" aria-current="true"' : ''}>${n.label}</a></li>`,
  ).join('');
  const menuLinks = [...NAV, { label: 'About', href: '/about.html', section: 'about' }, { label: 'Donate', href: '/donate.html', section: 'donate' }]
    .map((n) => `<li><a href="${n.href}">${n.label}</a></li>`)
    .join('');
  return `<a class="skip-link" href="#content">Skip to content</a>
<header class="site-header">
  <div class="site-header__inner">
    <a class="site-logo" href="/" aria-label="Curbox home">${LOGO_SVG}<span>Curbox</span></a>
    <nav class="site-nav" aria-label="Primary"><ul>${links}</ul></nav>
    <a class="btn btn--primary btn--sm site-header__cta" href="/download.html">Download</a>
    <details class="site-menu">
      <summary aria-label="Open menu"><span></span></summary>
      <nav class="site-menu__panel" aria-label="Mobile">
        <ul>${menuLinks}</ul>
        <a class="btn btn--primary" href="/download.html">Download Curbox</a>
      </nav>
    </details>
  </div>
</header>`;
}

function renderCrumbs(crumbs: Crumb[]): string {
  const items = crumbs
    .map((c, i) => {
      const name = esc(decode(c.name));
      return i === crumbs.length - 1
        ? `<li><span aria-current="page">${name}</span></li>`
        : `<li><a href="${esc(toPath(c.url))}">${name}</a></li>`;
    })
    .join('');
  return `<nav class="crumbs" aria-label="Breadcrumb"><ol>${items}</ol></nav>`;
}

function renderFooter(): string {
  const cols = FOOTER_COLUMNS.map(
    (col) =>
      `<div><h2>${col.title}</h2><ul>${col.links
        .map(([label, href]) =>
          isExternal(href)
            ? `<li><a href="${href}" target="_blank" rel="noopener">${label}</a></li>`
            : `<li><a href="${href}">${label}</a></li>`,
        )
        .join('')}</ul></div>`,
  ).join('');
  const year = new Date().getFullYear();
  return `<footer class="site-footer">
  <div class="site-footer__inner">
    <div class="site-footer__top">
      <div class="site-footer__brand">
        <a class="site-logo" href="/" aria-label="Curbox home">${LOGO_SVG}<span>Curbox</span></a>
        <p>A free, open source app blocker and screen time tracker for Android. No ads, no account, and it never connects to the internet.</p>
        <div class="cta-row"><a class="btn btn--primary btn--sm" href="/download.html">Download free</a></div>
      </div>
      ${cols}
    </div>
    <div class="site-footer__bottom">
      <span>&copy; 2024&ndash;${year} Curbox. Open source under GPL v3.</span>
      <ul class="site-footer__pills"><li>No ads</li><li>No account</li><li>Works offline</li></ul>
    </div>
  </div>
</footer>`;
}

export function siteChrome(): Plugin {
  return {
    name: 'curbox-site-chrome',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (!html.includes('<!-- site:')) return html;

        const path = ctx.path.replace(/index\.html$/, '');
        const found = findBreadcrumbs(html);
        const crumbs = found ?? fallbackCrumbs(html, path);
        const section = sectionOf(path, crumbs);

        let out = html
          .replace('<!-- site:header -->', renderHeader(section))
          .replace('<!-- site:footer -->', renderFooter())
          .replace('<!-- site:breadcrumbs -->', path === '/' ? '' : renderCrumbs(crumbs));

        // Pages that had no BreadcrumbList get one, matching what is shown.
        if (!found && path !== '/' && html.includes('<!-- site:breadcrumbs -->')) {
          const ld = {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: crumbs.map((c, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              name: decode(c.name),
              item: c.url,
            })),
          };
          out = out.replace('</head>', `<script type="application/ld+json">${JSON.stringify(ld)}</script>\n</head>`);
        }
        return out;
      },
    },
  };
}
