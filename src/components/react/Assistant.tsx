import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, apiFetch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';

/**
 * AI SEO assistant interface (Phase 7). Conversational island over the
 * /api/assistant API: creates conversations, posts messages, renders the
 * assistant's answers and the tools it executed. Answers come only from the
 * configured AI provider + persisted platform data.
 */

interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
}

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolName: string | null;
  createdAt: number;
}

interface Reply {
  conversationId: string;
  messageId: string;
  content: string;
  toolCalls: Array<{ tool: string }>;
}

export default function Assistant({ orgId }: { orgId: string }) {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadConversations = useCallback(async () => {
    try {
      const data = await apiFetch<{ conversations: Conversation[] }>(
        `/api/assistant/conversations?orgId=${encodeURIComponent(orgId)}`,
      );
      setConversations(data.conversations);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load conversations');
      setConversations([]);
    }
  }, [orgId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await loadConversations();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadConversations]);

  const openConversation = useCallback(
    async (conversationId: string) => {
      setActiveId(conversationId);
      setError(null);
      try {
        const data = await apiFetch<{ conversation: Conversation; messages: Message[] }>(
          `/api/assistant/conversations/${conversationId}?orgId=${encodeURIComponent(orgId)}`,
        );
        setMessages(data.messages);
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to load conversation');
      }
    },
    [orgId],
  );

  const newConversation = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await apiPost<{ conversation: Conversation }>('/api/assistant/conversations', {
        orgId,
        title: 'New conversation',
      });
      await loadConversations();
      setActiveId(data.conversation.id);
      setMessages([]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create conversation');
    } finally {
      setBusy(false);
    }
  }, [orgId, loadConversations]);

  const send = useCallback(async () => {
    const content = input.trim();
    if (!activeId || !content) return;
    setBusy(true);
    setError(null);
    setInput('');
    setMessages((current) => [
      ...current,
      {
        id: `local-${Date.now()}`,
        role: 'user',
        content,
        toolName: null,
        createdAt: Math.floor(Date.now() / 1000),
      },
    ]);
    try {
      const reply = await apiPost<Reply>(`/api/assistant/conversations/${activeId}/messages`, {
        orgId,
        content,
      });
      setMessages((current) => [
        ...current,
        {
          id: reply.messageId,
          role: 'assistant',
          content: reply.content,
          toolName: reply.toolCalls.at(-1)?.tool ?? null,
          createdAt: Math.floor(Date.now() / 1000),
        },
      ]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Assistant request failed');
    } finally {
      setBusy(false);
    }
  }, [activeId, input, orgId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  return (
    <div className="grid gap-4 md:grid-cols-[240px_1fr]">
      <aside className="rounded-lg border border-border bg-card p-3">
        <button
          type="button"
          onClick={() => void newConversation()}
          disabled={busy}
          className="w-full rounded-md bg-foreground px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          New conversation
        </button>
        <ul className="mt-3 space-y-1">
          {(conversations ?? []).map((conversation) => (
            <li key={conversation.id}>
              <button
                type="button"
                onClick={() => void openConversation(conversation.id)}
                className={`w-full rounded px-2 py-1.5 text-left text-sm ${
                  activeId === conversation.id
                    ? 'bg-muted font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-muted/40'
                }`}
              >
                {conversation.title}
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex min-h-96 flex-col rounded-lg border border-border bg-card">
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {conversations === null ? (
            <LoadingState label="Loading…" />
          ) : messages.length === 0 ? (
            <EmptyState title="Ask about your SEO data — rankings, backlinks, audits, or AI visibility. The assistant only reports data that exists in this workspace." />
          ) : (
            messages.map((message) => (
              <div
                key={message.id}
                className={`rounded-lg px-3 py-2 text-sm ${
                  message.role === 'user'
                    ? 'ml-auto max-w-[80%] bg-foreground text-primary-foreground'
                    : message.role === 'tool'
                      ? 'max-w-[90%] bg-muted/40 font-mono text-xs text-muted-foreground'
                      : 'max-w-[80%] bg-muted text-foreground'
                }`}
              >
                {message.role === 'tool' ? `tool: ${message.toolName ?? ''}` : null}
                <p className={message.role === 'tool' ? 'break-all' : 'whitespace-pre-wrap'}>
                  {message.content}
                </p>
              </div>
            ))
          )}
          {error && <ErrorState message={error} />}
          <div ref={bottomRef} />
        </div>
        <div className="flex gap-2 border-t border-border p-3">
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={activeId ? 'Ask a question…' : 'Start a conversation first'}
            disabled={!activeId || busy}
            className="flex-1 rounded-md border border-input px-3 py-2 text-sm disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={busy || !activeId || input.trim().length === 0}
            className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            {busy ? 'Thinking…' : 'Send'}
          </button>
        </div>
      </section>
    </div>
  );
}
