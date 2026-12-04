import ReactMarkdown from "react-markdown";
import "./markdown-body.css";

/**
 * O render do contrato: as mesmas opções do `MarkdownBody` do mural, sem
 * imagem. Uma imagem externa no corpo do modelo não carrega na prévia nem na
 * impressão. O `MarkdownBody` não muda. [F3]
 */
export function DocumentoMarkdown({ children, className = "" }: { children: string; className?: string }) {
  return (
    <div className={`markdown-body${className ? ` ${className}` : ""}`}>
      <ReactMarkdown
        disallowedElements={["img"]}
        components={{
          a: ({ href, children: linkChildren }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {linkChildren}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
