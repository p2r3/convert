import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import type { ConvertContext } from "../ui/ProgressStore.js";
import Formats, { Category, type CategoryType } from "src/Formats.ts";
import mime from "mime";
import normalizeMimeType from "../normalizeMimeType.ts";
import { InitializationError } from "src/errors.ts";

import {
  bundleTypstAssets,
  collectTypstAssetFiles,
  normalizeTypstAssetPaths,
  postprocessTypstFromPandoc,
  preprocessHtmlForTypst,
} from "./typst.ts";
import { changeExt, decode, encode } from "src/common/index.ts";
import { replaceImagesWithText, replaceVideosWithImages } from "./htmlMediaToText.ts";

// outputs whose pandoc template can include a table of contents
// oxfmt-ignore
const TOC_FORMATS = new Set([
  "html", "html4", "html5", "docx", "odt", "opendocument", "epub", "epub2", "epub3", "latex",
  "context", "markdown", "gfm", "rst", "asciidoc", "org", "typst", "ms", "texinfo",
]);
const TOC_OPTION = { type: "boolean", label: "Table of contents" } as const;

class pandocHandler implements FormatHandler {
  static formatNames: Map<string, string> = new Map([
    ["ansi", "ANSI terminal"],
    ["asciidoc", "modern AsciiDoc"],
    ["asciidoc_legacy", "AsciiDoc for asciidoc-py"],
    ["asciidoctor", "AsciiDoctor (= modern AsciiDoc)"],
    ["bbcode", "BBCode"],
    ["beamer", "LaTeX Beamer slides"],
    ["biblatex", "BibLaTeX bibliography"],
    ["bibtex", "BibTeX bibliography"],
    ["bits", "BITS XML, alias for jats"],
    ["chunkedhtml", "zip of linked HTML files"],
    ["commonmark", "CommonMark Markdown"],
    ["commonmark_x", "CommonMark with extensions"],
    ["context", "ConTeXt"],
    ["creole", "Creole 1.0"],
    ["csljson", "CSL JSON bibliography"],
    ["csv", Formats.CSV.name],
    ["djot", "Djot markup"],
    ["docbook", "DocBook v4"],
    ["docbook5", "DocBook v5"],
    ["docx", Formats.DOCX.name],
    ["dokuwiki", "DokuWiki markup"],
    ["dzslides", "DZSlides HTML slides"],
    ["endnotexml", "EndNote XML bibliography"],
    ["epub", "EPUB v3"],
    ["epub2", "EPUB v2"],
    ["epub3", "EPUB v3"],
    ["fb2", "FictionBook2"],
    ["gfm", "GitHub-Flavored Markdown"],
    ["haddock", "Haddock markup"],
    ["html", Formats.HTML.name],
    ["html4", "XHTML 1.0 Transitional"],
    ["html5", Formats.HTML.name],
    ["icml", "InDesign ICML"],
    ["ipynb", "Jupyter notebook"],
    ["jats", "JATS XML"],
    ["jira", "Jira/Confluence wiki markup"],
    ["json", Formats.JSON.name],
    ["latex", "LaTeX"],
    ["man", "roff man"],
    ["markdown", "Pandoc's Markdown"],
    ["markdown_mmd", "MultiMarkdown"],
    ["markdown_phpextra", "PHP Markdown Extra"],
    ["markdown_strict", "original unextended Markdown"],
    ["markdown_github", "GitHub-Flavored Markdown"],
    ["markua", "Markua"],
    ["mdoc", "mdoc manual page markup"],
    ["mediawiki", "MediaWiki markup"],
    ["ms", "roff ms"],
    ["muse", "Muse"],
    ["native", "native Haskell"],
    ["odt", "OpenDocument Text"],
    ["opendocument", "OpenDocument XML"],
    ["opml", "OPML"],
    ["org", "Emacs Org mode"],
    ["pdf", Formats.PDF.name],
    ["text", Formats.TEXT.name],
    ["pod", "Perl POD"],
    ["pptx", Formats.PPTX.name],
    ["revealjs", "reveal.js HTML slides"],
    ["ris", "RIS bibliography"],
    ["rst", "reStructuredText"],
    ["rtf", "Rich Text Format"],
    ["s5", "S5 HTML slides"],
    ["slideous", "Slideous HTML slides"],
    ["slidy", "Slidy HTML slides"],
    ["t2t", "txt2tags"],
    ["tei", "TEI Simple"],
    ["texinfo", "GNU Texinfo"],
    ["textile", "Textile"],
    ["tikiwiki", "TikiWiki markup"],
    ["tsv", "TSV table"],
    ["twiki", "TWiki markup"],
    ["typst", "Typst"],
    ["vimdoc", "Vimdoc"],
    ["vimwiki", "Vimwiki"],
    ["xlsx", Formats.XLSX.name],
    ["xml", Formats.XML.name],
    ["xwiki", "XWiki markup"],
    ["zimwiki", "ZimWiki markup"],
    ["mathml", "Mathematical Markup Language"],
  ]);

  static formatExtensions: Map<string, string> = new Map([
    ["html", "html"],
    ["html5", "html"],
    ["html4", "html"],
    ["chunkedhtml", "zip"],
    ["markdown", "md"],
    ["markdown_strict", "md"],
    ["markdown_mmd", "md"],
    ["markdown_phpextra", "md"],
    ["markdown_github", "md"],
    ["gfm", "md"],
    ["commonmark", "md"],
    ["commonmark_x", "md"],
    ["latex", "tex"],
    ["beamer", "tex"],
    ["context", "tex"],
    ["pdf", "pdf"],
    ["docx", "docx"],
    ["odt", "odt"],
    ["epub", "epub"],
    ["epub2", "epub"],
    ["epub3", "epub"],
    ["rst", "rst"],
    ["org", "org"],
    ["text", "txt"],
    ["json", "json"],
    ["native", "native"],
    ["docbook", "xml"],
    ["docbook4", "xml"],
    ["docbook5", "xml"],
    ["jats", "xml"],
    ["tei", "xml"],
    ["man", "1"],
    ["rtf", "rtf"],
    ["textile", "textile"],
    ["mediawiki", "wiki"],
    ["asciidoc", "adoc"],
    ["asciidoctor", "adoc"],
    ["asciidoc_legacy", "adoc"],
    ["revealjs", "html"],
    ["slidy", "html"],
    ["slideous", "html"],
    ["dzslides", "html"],
    ["s5", "html"],
    ["ipynb", "ipynb"],
    ["typst", "typ"],
    ["texinfo", "texi"],
    ["ms", "ms"],
    ["icml", "icml"],
    ["opml", "opml"],
    ["bibtex", "bib"],
    ["biblatex", "bib"],
    ["csljson", "json"],
    ["pptx", "pptx"],
    ["djot", "dj"],
    ["fb2", "fb2"],
    ["opendocument", "xml"],
    ["vimdoc", "txt"],
    ["mathml", "mml"],
  ]);

  public readonly name = "pandoc";
  public supportedFormats?: FileFormat[];
  public ready = false;

  private query?: (options: any) => Promise<any>;
  private convert?: (
    options: any,
    stdin: any,
    files: any,
  ) => Promise<{
    stdout: string;
    stderr: string;
    warnings: any;
  }>;

  async init() {
    const { query, convert } = await import("built/pandoc-js/pandoc.js");
    this.query = query;
    this.convert = convert;

    const inputFormats: string[] = await query({ query: "input-formats" });
    const outputFormats: string[] = await query({ query: "output-formats" });

    // Pandoc supports MathML natively but doesn't expose as a format
    outputFormats.push("mathml");

    const allFormats = new Set(inputFormats);
    outputFormats.forEach((format) => allFormats.add(format));

    this.supportedFormats = [];
    for (const internal of allFormats) {
      let format = internal;
      // RevealJS seems to hang forever?
      if (format === "revealjs") continue;
      // Typst compilation is handled by the dedicated Typst handler.
      if (format === "pdf") continue;
      // Pandoc's own AST serializations are waterfalls (see docs/WATERFALLS.md)
      if (format === "json" || format === "xml" || format === "native") continue;
      // Adjust plaintext format name to match other handlers
      if (format === "plain") format = "text";
      const name = pandocHandler.formatNames.get(format) || format;
      const extension = pandocHandler.formatExtensions.get(format) || format;
      const mimeType = normalizeMimeType(mime.getType(extension) || `text/${format}`);
      const categories: CategoryType[] = [];
      if (format === "xlsx") categories.push(Category.SPREADSHEET);
      else if (format === "pptx") categories.push(Category.PRESENTATION);
      if (name.toLowerCase().includes("text") || mimeType === "text/plain") {
        categories.push(Category.TEXT);
      } else {
        categories.push(Category.DOCUMENT);
      }
      const isOfficeDocument =
        format === "docx" ||
        format === "xlsx" ||
        format === "pptx" ||
        format === "odt" ||
        format === "ods" ||
        format === "odp";
      const isEpubInput = format === "epub" || format === "epub2" || format === "epub3";
      this.supportedFormats.push({
        name,
        format,
        extension,
        mime: mimeType,
        from: inputFormats.includes(internal) && !isEpubInput,
        to: outputFormats.includes(internal),
        internal,
        category: categories.length === 1 ? categories[0] : categories,
        lossless: !isOfficeDocument,
        options: TOC_FORMATS.has(internal) ? { toc: TOC_OPTION } : undefined,
      });
    }

    // Move HTML up, it's the only format that can embed resources
    const htmlIndex = this.supportedFormats.findIndex((c) => c.internal === "html");
    if (htmlIndex !== -1) {
      const htmlFormat = this.supportedFormats[htmlIndex];
      this.supportedFormats.splice(htmlIndex, 1);
      this.supportedFormats.unshift(htmlFormat);
    }
    const typstIndex = this.supportedFormats.findIndex((c) => c.internal === "typst");
    if (typstIndex !== -1) {
      const typstFormat = this.supportedFormats[typstIndex];
      this.supportedFormats.splice(typstIndex, 1);
      this.supportedFormats.splice(1, 0, typstFormat);
    }
    const jsonXmlFormats = this.supportedFormats.filter(
      (c) => c.mime === "application/json" || c.mime === "application/xml",
    );
    this.supportedFormats = this.supportedFormats.filter(
      (c) => c.mime !== "application/json" && c.mime !== "application/xml",
    );
    this.supportedFormats.push(...jsonXmlFormats);

    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    if (!this.ready || !this.query || !this.convert)
      throw new InitializationError("Handler not initialized.");

    const outputFiles: FileData[] = [];

    ctx?.log(`Initialising Pandoc for ${inputFormat.name} -> ${outputFormat.name}...`);

    let i = 0;
    for (const inputFile of inputFiles) {
      const vfsInputName = inputFile.name.replace(/^.*[/\\]/, "") || "input.bin";
      const shouldNormalizeHtmlForTypst =
        inputFormat.internal === "html" &&
        (outputFormat.internal === "pdf" || outputFormat.internal === "typst");
      let sourceBytes = shouldNormalizeHtmlForTypst
        ? encode(preprocessHtmlForTypst(decode(inputFile.bytes)))
        : inputFile.bytes;
      // Pandoc drops videos, and plain text can't show images either.
      const isPlainText = outputFormat.internal === "plain";
      if (inputFormat.internal === "html" && (isPlainText || outputFormat.extension === "md")) {
        let html = await replaceVideosWithImages(decode(inputFile.bytes));
        if (isPlainText) html = await replaceImagesWithText(html);
        sourceBytes = encode(html);
      }
      const files: Record<string, any> = {
        [vfsInputName]: new Blob([sourceBytes]),
      };

      const progressMsg = `Converting ${inputFile.name}...`;
      ctx?.progress(progressMsg, i / inputFiles.length);
      ctx?.log(progressMsg);

      const options: Record<string, any> = {
        from: inputFormat.internal,
        to: outputFormat.internal,
        "input-files": [vfsInputName],
        "output-file": "output",
        "embed-resources": true,
        "html-math-method": "mathjax",
      };

      if (outputFormat.internal === "mathml") {
        options.to = "html";
        options["html-math-method"] = "mathml";
      }

      if (ctx?.options.toc) {
        options["table-of-contents"] = true;
        // the toc is part of the document template, so it needs a full document
        options.standalone = true;
      }

      if (outputFormat.internal === "typst") {
        options.standalone = true;
        options["extract-media"] = "media";
      }

      const { stderr, warnings } = await this.convert(options, null, files);

      if (stderr) throw new Error(stderr);

      if (warnings && warnings.length > 0) {
        for (const warning of warnings) {
          ctx?.log(`Pandoc Warning: ${JSON.stringify(warning)}`, "warn");
        }
      }

      const outputBlob = files.output;
      if (!(outputBlob instanceof Blob)) {
        ctx?.log(`Pandoc failed to produce output for ${inputFile.name}`, "error");
        continue;
      }

      let bytes = await outputBlob.bytes();
      if (outputFormat.internal === "typst") {
        const normalizedTypst = normalizeTypstAssetPaths(
          postprocessTypstFromPandoc(decode(bytes)),
          await collectTypstAssetFiles(files, [vfsInputName]),
        );
        const bundledTypst = await bundleTypstAssets(normalizedTypst, files, [vfsInputName]);
        bytes = encode(bundledTypst);
      }
      const name = changeExt(inputFile.name, outputFormat.extension);

      outputFiles.push({ bytes, name });
      i++;
    }

    ctx?.progress("Conversion complete!", 1);
    ctx?.log(`Successfully converted ${outputFiles.length} files.`);

    return outputFiles;
  }
}

export default pandocHandler;
