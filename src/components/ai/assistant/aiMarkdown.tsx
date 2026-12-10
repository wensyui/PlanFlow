import { useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import { Check, Copy } from 'lucide-react'

/**
 * Links are limited to http(s). Raw HTML is disabled and the tree is sanitized
 * again, so model output cannot inject scripts, event handlers or javascript:.
 */
const sanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https'],
  },
}

function CodeBlock({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLPreElement | null>(null)
  const [copied, setCopied] = useState(false)
  async function copy() {
    const text = ref.current?.innerText || ''
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }
  return <div className="ai-md-code">
    <button type="button" className="ai-md-code-copy" onClick={() => { void copy() }} aria-label="复制代码">
      {copied ? <Check size={12}/> : <Copy size={12}/>} {copied ? '已复制' : '复制'}
    </button>
    <pre ref={ref}>{children}</pre>
  </div>
}

const components: Components = {
  a({ href, children }) {
    if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>
    return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
  },
  img() {
    return null
  },
  table({ children }) {
    return <div className="ai-md-table"><table>{children}</table></div>
  },
  pre({ children }) {
    return <CodeBlock>{children}</CodeBlock>
  },
}

export function AiMarkdown({ content }: { content: string }) {
  if (!content.trim()) return null
  return <div className="ai-md">
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[[rehypeSanitize, sanitizeSchema]]}
      skipHtml
      components={components}
    >
      {content}
    </ReactMarkdown>
  </div>
}
