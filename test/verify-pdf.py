import json
import re
from pathlib import Path
from urllib.parse import unquote

import fitz


def check_stress(file, expected, paper):
    with fitz.open(file) as pdf:
        assert not pdf.is_repaired, file.name
        assert 4 <= len(pdf) <= 20, (file.name, len(pdf))
        page_text = [page.get_text() for page in pdf]
        text = "\n".join(page_text)
        compact = re.sub(r"\s+", "", text)
        for label in ("code", "inline", "cell", "url"):
            assert expected[label] in compact, (file.name, label, len(expected[label]))
        for marker in ("长行打印回归", "中文单元格", "嵌套项目", "结束标记", "FinalMarkerHere", "UnsavedBufferMarker", "图片未嵌入：无网络图"):
            assert marker in text, (file.name, marker)
        assert "THISSCRIPTMUSTNOTAPPEAR" not in text
        assert "\\frac" not in text
        assert re.findall(r"\bRow(\d{3})\b", text) == [f"{i:03}" for i in range(96)]
        assert re.findall(r"\bcode(\d{3})\b", text) == [f"{i:03}" for i in range(120)]
        table_pages = [value for value in page_text if re.search(r"\bRow\d{3}\b", value)]
        assert len(table_pages) >= 2 and all("TableHeadA" in value for value in table_pages)
        assert expected["url"] in {link.get("uri") for page in pdf for link in page.get_links()}
        target_page = next(i for i, value in enumerate(page_text) if "结束标记\nFinalMarkerHere" in value)
        assert any(link["kind"] in (fitz.LINK_GOTO, fitz.LINK_NAMED) and link.get("page") == target_page
               for page in pdf for link in page.get_links())
        assert any("结束标记" in item[1] for item in pdf.get_toc()), pdf.get_toc()
        max_right = 0
        positions = {}
        colors = set()
        drawings = 0
        for page in pdf:
            assert abs(page.rect.width - paper[0]) < 2 and abs(page.rect.height - paper[1]) < 2, page.rect
            assert page.get_text().strip(), (file.name, page.number, "blank page")
            for block in page.get_text("rawdict")["blocks"]:
                for line in block.get("lines", []):
                    chars = [char for span in line["spans"] for char in span["chars"]]
                    content = "".join(char["c"] for char in chars)
                    for keyword in ("first", "indentFour", "indentEight"):
                        if keyword in content:
                            positions[keyword] = next(char["origin"][0] for char in chars if char["c"].strip())
                    for span in line["spans"]:
                        span_text = "".join(char["c"] for char in span["chars"])
                        if not span_text.strip():
                            continue
                        x0, y0, x1, y1 = span["bbox"]
                        assert x0 >= 37 and y0 >= 35 and x1 <= page.rect.width - 37 and y1 <= page.rect.height - 35, (page.number, span_text[:40], span["bbox"])
                        max_right = max(max_right, x1)
                        colors.add(span["color"])
            drawings += sum(item.get("fill") and item["fill"][1] > .45 and item["fill"][0] < .3 for item in page.get_drawings() if item.get("fill"))
            bitmap = page.get_pixmap()
            assert bitmap.width > 0 and bitmap.height > 0
        first = positions["indentFour"] - positions["first"]
        second = positions["indentEight"] - positions["indentFour"]
        assert first > 10 and abs(first - second) < 0.3, positions
        assert len(colors) >= 4, colors
        assert drawings == 2, (file.name, drawings)
        if paper[1] > paper[0]:
            for label, marker in (("code", "CodeStart"), ("table", "Row000"), ("media", "图片与数学")):
                sample = next(page for page in pdf if marker in page.get_text())
                sample.get_pixmap(matrix=fitz.Matrix(1.3, 1.3)).save(file.with_name(f"layout-{label}.png"))
        print(f"{file.name}: {len(pdf)} pages; {len(table_pages)} table pages; max-x={max_right:.1f}pt; two SVGs; content/glyphs/links verified")


def rgb(value):
    if value.startswith("#"):
        return tuple(bytes.fromhex(value[1:7]))
    return tuple(int(component) for component in re.findall(r"\d+", value)[:3])


def near_color(actual, expected):
    return actual is not None and all(abs(component * 255 - channel) <= 2 for component, channel in zip(actual, expected))


def canonical_file_uri(uri):
    return re.sub(r"^(file:///[a-z]):", lambda part: part[1].lower() + ":", unquote(uri), flags=re.IGNORECASE)


def check_fidelity(output):
    baseline = json.loads((output / "原生预览样式.json").read_text(encoding="utf-8"))
    for mode, name in (("light", "花式格式验收.pdf"), ("dark", "花式格式验收-深色.pdf")):
        preview = baseline[mode]
        with fitz.open(output / name) as pdf:
            assert not pdf.is_repaired and not pdf.is_encrypted
            text = "\n".join(page.get_text() for page in pdf)
            for marker in ("粗体文本", "斜体文本", "删除文本", "QuoteFidelity", "InlineCodeFidelity", "CellCodeFidelity",
                           "SyntaxStringFidelity", "HighlightCommentFidelity", "CustomStyleFidelity", "InlineStyleFidelity",
                           "PreviewDiagramFidelity", "PdfDiagramFidelity", "展开内容静态保留。", "链接目标文本。"):
                assert marker in text, (mode, marker)
            assert not any(marker in text for marker in ("flowchart LR", "\\frac", "图片未嵌入", "图片无法解码")), mode
            spans = [span for page in pdf for block in page.get_text("dict")["blocks"]
                     for line in block.get("lines", []) for span in line["spans"]]
            code = next(span for span in spans if span["text"] == "InlineCodeFidelity")
            assert code["color"] == int.from_bytes(bytes(rgb(preview["codeColor"]))), (mode, code)
            assert abs(code["size"] - float(preview["fontSize"].rstrip("px")) * .75) < .1, (mode, code)
            assert code["font"].lower().startswith(preview["codeFont"].split(",")[0].strip('" ').lower()), (mode, code)
            custom = next(span for span in spans if span["text"] == "CustomStyleFidelity")
            assert custom["color"] == int.from_bytes(bytes(rgb(preview["cssColor"]))), (mode, custom)
            assert next(span for span in spans if span["text"] == "InlineStyleFidelity")["color"] == 0x713580
            drawing = [item for page in pdf for item in page.get_drawings()]
            assert any(near_color(item["fill"], rgb(preview["codeBackground"])) and any(part[0] == "c" for part in item["items"])
                       and item["rect"].intersects(fitz.Rect(code["bbox"])) for item in drawing), (mode, "code fill and rounded corners")
            assert any(near_color(item["fill"], rgb(preview["cssBackground"])) for item in drawing), (mode, "custom CSS fill")
            svg = [item for item in drawing if near_color(item["fill"], (19, 122, 104))]
            assert len(svg) >= 3, (mode, "SVG, responsive SVG and CSS background image")
            assert any(abs(item["rect"].width - 90) < 1 and abs(item["rect"].height - 21.75) < 1 for item in svg), (mode, "explicit image size")
            assert any(page.get_images() for page in pdf), (mode, "embedded raster")
            assert any(near_color(item["fill"], rgb(preview["editorBackground"])) for item in drawing), (mode, "page theme")
            links = [link for page in pdf for link in page.get_links()]
            assert any(link.get("uri") == "https://example.invalid/fidelity?q=first#second" for link in links), links
            assert any(link.get("uri") == "mailto:preview@example.invalid" for link in links), links
            assert any(link["kind"] in (fitz.LINK_NAMED, fitz.LINK_GOTO) for link in links), links
            assert any(pdf.xref_get_key(link["xref"], "A/S")[1] == "/URI"
                       and canonical_file_uri(pdf.xref_get_key(link["xref"], "A/URI")[1]) == canonical_file_uri(baseline["localLink"])
                       for link in links), links
            assert all(not re.search(r"/(?:JavaScript|JS|Launch|EmbeddedFile)\b", pdf.xref_object(xref))
                       for xref in range(1, pdf.xref_length())), name
        print(f"Fidelity {mode}: native inline-code color/size, rounded background, local styles, SVG and raster, diagrams, links and no active PDF actions verified")

    with fitz.open(output / "花式格式验收.pdf") as first, fitz.open(output / "花式格式验收-重复.pdf") as second:
        assert len(first) == len(second)
        for a, b in zip(first, second):
            assert a.get_text() == b.get_text()
            assert a.get_pixmap().samples == b.get_pixmap().samples
            assert [(link["kind"], link.get("uri"), link.get("file"), link["from"]) for link in a.get_links()] == [
                (link["kind"], link.get("uri"), link.get("file"), link["from"]) for link in b.get_links()]
        print(f"Fidelity repeat: {len(first)} pages; identical rendered pixels, text and link annotations")


def main():
    output = Path(__file__).resolve().parents[1] / "test-output"
    expected = json.loads((output / "expectations.json").read_text(encoding="utf-8"))
    check_stress(output / "长行回归.pdf", expected, (595.3, 841.9))
    check_stress(output / "长行回归-Letter横向.pdf", expected, (792, 612))
    with fitz.open(output / "图片异常.pdf") as pdf:
        assert len(pdf) == 1
        assert "[图片无法解码：损坏图片]" in pdf[0].get_text()
        print("图片异常.pdf: corrupt image replaced with a readable label")
    with fitz.open(output / "公开样例指南.pdf") as pdf:
        assert not pdf.is_repaired
        text = "\n".join(page.get_text() for page in pdf)
        for marker in ("公开样例指南", "选择整理方式", "夏日书目", "library import --draft", "回退方案"):
            assert marker in text, marker
        assert all(page.get_pixmap().width > 0 for page in pdf)
        links = [link for page in pdf for link in page.get_links()]
        local_targets = [Path(__file__).parent / "fixtures" / "fidelity" / name for name in ("附录.txt", "preview.css", "")]
        actual_targets = {canonical_file_uri(pdf.xref_get_key(link["xref"], "A/URI")[1])
                          for link in links if pdf.xref_get_key(link["xref"], "A/S")[1] == "/URI"}
        assert all(canonical_file_uri(target.resolve().as_uri()) in actual_targets for target in local_targets), actual_targets
        print(f"公开样例指南.pdf: {len(pdf)} pages; local text, CSS and directory links verified")
    with fitz.open(output / "双图表回归.pdf") as pdf:
        text = "\n".join(page.get_text() for page in pdf)
        assert "flowchart LR" not in text and "sequenceDiagram" not in text
        diagram = next(page for page in pdf if "SampleImporter" in page.get_text())
        for label in ("SampleImporter", "SampleArchive", "SampleEditor"):
            assert label in diagram.get_text(), label
        paths = diagram.get_drawings()
        assert len(paths) >= 15
        assert any(color and all(abs(c - v / 255) < .02 for c, v in zip(color, (35, 107, 142)))
               for item in paths for color in (item.get("color"), item.get("fill")))
        second = next(page for page in pdf if "SampleClient" in page.get_text())
        assert second.number > diagram.number
        assert "ReadSnapshot" in second.get_text()
        assert "ReturnSummary" in second.get_text()
        assert len(second.get_drawings()) >= 10
        print(f"Mermaid report: {len(pdf)} pages; charts on pages {diagram.number + 1}, {second.number + 1}; native blue and vector paths verified")
    with fitz.open(output / "Mermaid异常.pdf") as pdf:
        text = "\n".join(page.get_text() for page in pdf)
        assert all(label in text for label in ("InvalidSourceMarker", "HealthyNode", "HealthyArrow"))
        assert "sequenceDiagram" not in text and "THISSCRIPTMUSTNOTAPPEAR" not in text
        assert any(len(page.get_drawings()) > 3 for page in pdf)
        print("Mermaid mixed: invalid source retained; valid sequence diagram printed; document script removed")
    with fitz.open(output / "Mermaid入口迁移.pdf") as pdf:
        text = pdf[0].get_text()
        assert "RelocatedNode" in text and "SecondNode" in text and "flowchart LR" not in text
        assert len(pdf[0].get_drawings()) >= 5
        print("Mermaid relocated: manifest-declared webview-out entry loaded and printed as vectors")
    check_fidelity(output)
    with fitz.open(output / "资源安全边界.pdf") as pdf:
        text = "\n".join(page.get_text() for page in pdf)
        assert all(marker in text for marker in ("SafeBodyFidelity", "DisabledLinkFidelity", "图片未嵌入：远程图片", "图片未嵌入：越界图片"))
        assert all(marker not in text for marker in ("DOCUMENT_SCRIPT_RAN", "HANDLER_RAN", "OUT_OF_SCOPE_IMAGE"))
        assert all(not page.get_links() and not page.get_images() for page in pdf)
        print("Resource boundary: remote and out-of-scope assets were omitted; document scripts, iframe and unsafe link are inactive")


if __name__ == "__main__":
    main()
