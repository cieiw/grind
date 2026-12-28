-- Execute no SQL Editor antes de publicar esta vers?o em um banco existente.
-- A renomea??o preserva os dados e as pol?ticas de acesso.
do $$
begin
  if to_regclass('public.grind_states') is not null
     and to_regclass('public.notes_states') is null then
    alter table public.grind_states rename to notes_states;
  end if;
end $$;
