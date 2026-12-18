"""Rebuild static portfolio pages and sitemap from the bilingual sources."""
import argparse
import json
import posixpath
from datetime import date
from html import escape
from pathlib import Path
from string import Template
from xml.etree import ElementTree as ET

SRC = Path(__file__).resolve().parent
ROOT = SRC.parent
BASE = "https://limaronaldo.github.io/"
AUTHOR = {"@id": BASE + "#ronaldo-lima"}
SITE = {"@id": BASE + "#website"}
GITHUB = "https://github.com/limaronaldo"
LINKEDIN = "https://www.linkedin.com/in/limaronaldo/"
LANGUAGES = {"pt": "pt-BR", "en": "en"}
PRIMARY = ("about", "projects", "open-source", "research", "writing", "contact")
LABELS = {
    "about": ("Sobre", "About"),
    "engineering": ("Engenharia", "Engineering"),
    "projects": ("Projetos", "Projects"),
    "open-source": ("Open source", "Open source"),
    "case-studies": ("Estudos de caso", "Case studies"),
    "research": ("Pesquisa", "Research"),
    "lab": ("Laboratório", "Lab"),
    "writing": ("Artigos", "Articles"),
    "stack": ("Stack", "Stack"),
    "cv": ("Trajetória / CV", "Career / CV"),
    "contact": ("Contato", "Contact"),
}


def template(name, **values):
    text = (SRC / "templates" / (name + ".html")).read_text(encoding="utf-8")
    return Template(text.strip()).substitute(values)


def navigation(lang, slug):
    pt = lang == "pt"
    other = "en" if pt else "pt"

    def relative(dest):
        return posixpath.relpath(dest or ".", slug or ".") + "/"

    def links(items):
        result = []
        for dest in items:
            current = ""
            if slug == dest:
                current = ' aria-current="page"'
            elif slug.startswith(dest + "/"):
                current = ' aria-current="true"'
            label = LABELS[dest][0 if pt else 1]
            result.append(f'<a href="{relative(dest)}"{current}>{label}</a>')
        return "\n".join(result)

    header = template(
        "header", skip="Ir para o conteúdo" if pt else "Skip to content",
        start="início" if pt else "home", home=relative(""),
        primary="Navegação principal" if pt else "Main navigation",
        links=links(PRIMARY), label="Idioma" if pt else "Language",
        current=lang.upper(), other=other.upper(), language=LANGUAGES[other],
        alternate=relative(f"../{other}/{slug}"),
        read="Read in English" if pt else "Ler em português",
    )
    if slug.split("/")[0] == "writing":
        note = "Artigos de Ronaldo Lima · São Paulo, Brasil" if pt else "Articles by Ronaldo Lima · São Paulo, Brazil"
    else:
        note = ("Os resultados dos testes são os relatados nas fontes de cada projeto."
                if pt else "Test results are those reported in each project's sources.")
    footer = template(
        "footer", country="Brasil" if pt else "Brazil", github=GITHUB, linkedin=LINKEDIN,
        label="Todas as páginas" if pt else "All pages", links=links(LABELS), note=note,
    )
    return header, footer


def structured_data(meta, url, lang, slug):
    root = url == BASE
    article = meta.get("article")
    person = {
        "@type": "Person", **AUTHOR, "name": "Ronaldo Lima", "alternateName": "limaronaldo",
        "sameAs": [GITHUB, LINKEDIN], "url": BASE + lang + "/about/",
        "jobTitle": "Head de Tecnologia" if lang == "pt" else "Head of Technology",
        "worksFor": {
            "@type": "Organization", "@id": "https://www.ibvi.ai/#organization",
            "name": "Instituto Brasileiro de Valores Imobiliários",
            "alternateName": "IBVI", "url": "https://www.ibvi.ai/",
        },
    }
    person.update(meta.get("profile", {}))
    common = {
        "url": url, "description": meta["description"],
        "inLanguage": list(LANGUAGES.values()) if root else LANGUAGES[lang],
    }
    page = {
        "@type": meta["type"], "@id": url + "#webpage", **common,
        "name": article["headline"] if article else meta["title"], "isPartOf": SITE,
    }
    for field in ("about", "citation", "hasPart", "relatedLink"):
        if field in meta:
            page[field] = meta[field]
    website = {
        "@type": "WebSite", **SITE, "name": person["name"], "url": BASE,
        "inLanguage": list(LANGUAGES.values()), "author": AUTHOR,
    }
    nodes = [website, page, person]
    if root:
        pass
    elif article:
        writing_url = BASE + lang + "/writing/"
        writing_page = {"@id": writing_url + "#webpage"}
        page["isPartOf"] = writing_page
        page["mainEntity"] = {"@id": url + "#article"}
        nodes.append({
            "@type": "CollectionPage", **writing_page, "url": writing_url,
            "inLanguage": LANGUAGES[lang], "isPartOf": SITE,
        })
        nodes.append({
            "@type": "Article", **page["mainEntity"], **common, **article,
            "dateModified": meta.get("lastmod", article["datePublished"]),
            "image": BASE + ("assets/social-pt.png" if lang == "pt" else "assets/social-en.png"),
            "mainEntityOfPage": {"@id": page["@id"]}, "author": AUTHOR,
        })
    elif slug in ("", "about", "cv"):
        page["mainEntity"] = AUTHOR
    else:
        page["author"] = AUTHOR
    data = {"@context": "https://schema.org", "@graph": nodes}
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def story_fields(lang, meta):
    article = meta["article"]
    day = date.fromisoformat(article["datePublished"])
    if lang == "pt":
        months = "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro"
        display = f"{day.day} de {months.split()[day.month - 1]} de {day.year}"
    else:
        months = "January February March April May June July August September October November December"
        display = f"{months.split()[day.month - 1]} {day.day}, {day.year}"
    return dict(date=day.isoformat(), display_date=display, lead=escape(meta["lead"]),
                section=escape(article["articleSection"]), headline=escape(article["headline"]))


def render(route, meta, body, stories):
    lang = route.split("/")[0] or "pt"
    slug = route[3:].rstrip("/")
    url = BASE + route
    assets = "../" * route.count("/") + "assets/"
    header = footer = extra = ""
    if route:
        header, footer = navigation(lang, slug)
        # Apply responsive navigation and filters before first paint in supporting browsers.
        extra = f'<script defer blocking="render" src="{assets}site.js"></script>'
        if slug.split("/")[0] == "writing":
            extra += f'\n<link rel="stylesheet" href="{assets}writing.css">'
        if slug == "writing":
            meta["hasPart"] = [
                {
                    "@type": "Article",
                    "@id": BASE + path + "#article",
                    "url": BASE + path,
                    "headline": info["article"]["headline"],
                    "datePublished": info["article"]["datePublished"],
                }
                for path, info in stories
            ]
            cards = [template("story", number=f"{i:02}", link=path.removeprefix(route),
                              **story_fields(lang, info))
                     for i, (path, info) in enumerate(stories, 1)]
            body = body.replace("{{stories}}", "\n".join(cards))
        if "article" in meta:
            intro = template("intro", label=LABELS["writing"][0 if lang == "pt" else 1],
                             by="Por" if lang == "pt" else "By", **story_fields(lang, meta))
            body = body.replace("{{intro}}", intro)
            body = body.replace("{{bio}}", template("bio-" + lang))
    pt_url = BASE + "pt/" + route[3:]
    return template(
        "page", language=LANGUAGES[lang], lang=lang, base=BASE, url=url,
        pt=pt_url, en=BASE + "en/" + route[3:], default=pt_url if slug else BASE,
        title=escape(meta["title"]), description=escape(meta["description"]),
        kind="article" if "article" in meta else "website",
        locale="pt_BR" if lang == "pt" else "en_US",
        assets=assets, extra=extra, graph=structured_data(meta, url, lang, slug),
        body_class="" if route else "dark", header=header, footer=footer, body=body,
    ) + "\n"


def sources():
    pages = {"": SRC / "pages/root.html"}
    for lang in LANGUAGES:
        folder = SRC / "pages" / lang
        for source in sorted(folder.rglob("*.html")):
            slug = source.relative_to(folder).with_suffix("").as_posix()
            route = lang + "/" + ("" if slug == "home" else slug + "/")
            pages[route] = source
    for route in pages:
        if route:
            for lang in LANGUAGES:
                if lang + route[2:] not in pages:
                    raise ValueError(f"Missing {lang} translation for {route}")
    return pages


def generate():
    outputs = {}
    pages = {}
    articles = {lang: [] for lang in LANGUAGES}
    sitemap = ET.Element("urlset", xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")
    for route, source in sources().items():
        info, body = source.read_text(encoding="utf-8").split("\n---\n", 1)
        meta = json.loads(info)
        pages[route] = meta, body.strip()
        if "article" in meta:
            articles[route[:2]].append((route, meta))
    for stories in articles.values():
        stories.sort(key=lambda item: item[1]["article"]["datePublished"], reverse=True)
    for route, (meta, body) in pages.items():
        outputs[route + "index.html"] = render(route, meta, body, articles.get(route[:2], []))
        entry = ET.SubElement(sitemap, "url")
        ET.SubElement(entry, "loc").text = BASE + route
        modified = meta.get("lastmod", meta.get("article", {}).get("datePublished"))
        if modified:
            ET.SubElement(entry, "lastmod").text = modified
    ET.indent(sitemap)
    outputs["sitemap.xml"] = ET.tostring(sitemap, encoding="unicode", xml_declaration=True) + "\n"
    outputs["sitemap.txt"] = "".join(BASE + route + "\n" for route in pages)
    return outputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare without writing")
    parser.add_argument("--output", type=Path, default=ROOT, help="Destination for HTML, XML and TXT")
    args = parser.parse_args()
    outputs = generate()
    existing = {p.relative_to(args.output).as_posix() for lang in LANGUAGES
                for p in (args.output / lang).rglob("index.html")}
    stale = existing - outputs.keys()
    if stale:
        raise SystemExit(f"Pages without sources, review before removing: {sorted(stale)}")
    changed = []
    for name, content in outputs.items():
        dest = args.output / name
        data = content.encode("utf-8")
        if dest.is_file() and dest.read_bytes() == data:
            continue
        changed.append(name)
        if not args.check:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
    if args.check and changed:
        raise SystemExit(f"Run python3 _src/build.py to update: {changed}")
    print(f"{len(outputs)-2} pages and two sitemaps, {len(changed)} files updated")


if __name__ == "__main__":
    main()
