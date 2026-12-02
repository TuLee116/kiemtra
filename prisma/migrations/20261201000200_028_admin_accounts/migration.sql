create table admin_accounts (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
  password_hash text not null,
  role text not null check (role in ('owner', 'admin')),
  active boolean not null default true check (role <> 'owner' or active),
  credential_version integer not null default 1,
  created_at timestamptz not null default now()
);

create unique index admin_accounts_single_owner_idx on admin_accounts (role) where role = 'owner';

create table admin_sessions (
  token_hash text primary key,
  account_id uuid not null references admin_accounts(id) on delete cascade,
  credential_version integer not null,
  expires_at timestamptz not null
);

create index admin_sessions_expiration_idx on admin_sessions(expires_at);
