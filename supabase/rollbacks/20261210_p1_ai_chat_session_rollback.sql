-- Rollback for 20261210_p1_ai_chat_session.sql.
-- This deletes AI chat history. It does not touch user_projects or any AI
-- configuration/pricing/usage table.
-- DO NOT EXECUTE without explicit authorization and a backup.

begin;

drop trigger if exists planflow_ai_chat_generation_guard on public.ai_chat_messages;
drop function if exists public.planflow_ai_chat_generation_guard();
drop function if exists public.clear_ai_chat_conversation(uuid);
drop table if exists public.ai_chat_messages cascade;
drop table if exists public.ai_chat_conversations cascade;

commit;
