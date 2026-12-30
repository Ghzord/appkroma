'use strict';

async function connectSupabase(config, recoveryTokens) {
  if (!window.supabase) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js';
      script.integrity = 'sha384-A97u3Qnt9GZHURO9YJZRe7VQgGUeFzcv6I1oIGnUTxQrCxnpQMwR0/G8F2zt9abZ';
      script.crossOrigin = 'anonymous';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Não foi possível carregar a conexão com o Supabase.'));
      document.head.append(script);
    });
  }

  const client = window.supabase.createClient(config.url, config.key);
  // Keep the emailed session separate from any account signed in on this device.
  let recovery;
  if (recoveryTokens?.access_token && recoveryTokens.refresh_token) {
    const isolated = window.supabase.createClient(config.url, config.key, {
      auth: { storageKey: 'kroma-recovery', persistSession: false, detectSessionInUrl: false, autoRefreshToken: false }
    });
    const result = await isolated.auth.setSession(recoveryTokens);
    if (!result.error) recovery = isolated.auth;
  }
  const table = () => client.from('kroma_calculations');
  const columns = 'id,calculated_at,data';
  const profile = account => account ? {
    id: account.id,
    email: account.email,
    name: typeof account.user_metadata?.name === 'string' ? account.user_metadata.name : account.email
  } : null;

  function unwrap(result) {
    if (!result.error) return result.data;
    const code = result.error.code;
    const messages = {
      invalid_credentials: 'E-mail ou senha incorretos.',
      email_not_confirmed: 'Confirme seu e-mail antes de entrar.',
      user_already_exists: 'Este e-mail já está cadastrado.',
      weak_password: 'Escolha uma senha mais forte.',
      same_password: 'Escolha uma senha diferente da anterior.',
      over_email_send_rate_limit: 'Aguarde antes de solicitar outro e-mail.',
      over_request_rate_limit: 'Muitas tentativas. Aguarde e tente novamente.',
      PGRST205: 'A tabela de estoque ainda precisa ser configurada no Supabase.',
      23514: 'Confira os valores informados.'
    };
    throw new Error(messages[code] || 'Não foi possível concluir a operação no Supabase.');
  }

  function record(row) {
    return { ...row.data, market: ['B2B', 'TikTok Shop'].includes(row.data.saleType) ? row.data.saleType : row.data.market, id: row.id, date: row.calculated_at };
  }

  function calculation(input) {
    const { values, market = 'Venda direta', extras, price, cost } = input || {};
    const fields = ['name', 'weight', 'filament', 'days', 'hours', 'minutes', 'machine', 'labor',
      'failure', 'fees', 'fixedFee', 'margin', 'priceOverride', 'quantity', 'setupCost', 'laborScope', 'other', 'printer-watts', 'energy-rate', 'city', 'provider', 'printer', 'material', 'customer', 'documentId', 'whatsapp', 'email', 'notes', 'folder', 'directMargin', 'directFailure', 'directPrice',
      'directUnitPrice', 'shopeeUnitPrice', 'shopeeSettings', 'mlUnitPrice', 'mlSettings', 'tiktokUnitPrice', 'tiktokSettings', 'b2bUnitPrice', 'b2bSettings'];
    const validValue = value => (typeof value === 'string' && value.length <= 500) || Number.isFinite(value);
    if (!values || typeof values !== 'object' || Array.isArray(values) ||
      (values.name !== undefined && typeof values.name !== 'string') ||
      (values.laborScope !== undefined && !['unit', 'order'].includes(values.laborScope)) ||
      !['Venda direta', 'Shopee', 'Mercado Livre', 'TikTok Shop', 'B2B'].includes(market) ||
      !Number.isFinite(price) || price < 0 || !Number.isFinite(cost) || cost < 0 ||
      (extras !== undefined && (!Array.isArray(extras) || extras.length > 200 ||
        extras.some(item => typeof item?.name !== 'string' || item.name.length > 500 ||
          !validValue(item.amount) || (item.scope !== undefined && !['unit', 'order'].includes(item.scope)))))) {
      throw new Error('Há dados inválidos no cálculo.');
    }
    const clean = {};
    for (const field of fields) {
      if (values[field] === undefined) continue;
      if (!validValue(values[field])) throw new Error('Há dados inválidos no cálculo.');
      clean[field] = values[field];
    }
    // Mantém compatibilidade com a restrição de canais do banco.
    const channel = ['B2B', 'TikTok Shop'].includes(market) ? { market: 'Venda direta', saleType: market } : { market };
    return { values: clean, ...channel, extras, price, cost };
  }

  async function list(owner) {
    const { count } = await table().select('id', { count: 'exact', head: true }).eq('user_id', owner).throwOnError();
    if (!count) return [];
    const records = [];
    const batchSize = 100;
    for (let offset = 0; offset < count;) {
      const result = await table().select(columns).eq('user_id', owner)
        .order('calculated_at', { ascending: false }).order('id', { ascending: false })
        .range(offset, offset + batchSize - 1);
      const rows = unwrap(result);
      if (!rows.length) break;
      records.push(...rows.map(record));
      offset += rows.length;
    }
    return records;
  }

  async function importRows(owner, items) {
    if (!Array.isArray(items) || items.length > 2000) {
      throw new Error('Selecione um arquivo de histórico válido com até 2.000 cálculos.');
    }
    const rows = new Map();
    for (const item of items) {
      const date = Date.parse(item?.date);
      if (typeof item?.id !== 'string' || !item.id || item.id.length > 128 || !Number.isFinite(date)) {
        throw new Error('O arquivo contém um cálculo inválido.');
      }
      const payload = calculation(item);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.id));
      const id = 'import-' + [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      if (!rows.has(id)) rows.set(id, { id, user_id: owner, calculated_at: new Date(date).toISOString(), data: payload });
    }
    if (!rows.size) return 0;
    const result = await table().upsert([...rows.values()], {
      onConflict: 'user_id,id', ignoreDuplicates: true, count: 'exact'
    });
    unwrap(result);
    return result.count ?? 0;
  }

  async function filamentRequest(path, method, body, owner) {
    const stock = () => client.from('kroma_filaments');
    const columns = 'id,name,material,color,grams,status';
    if (path === 'filaments' && method === 'GET') {
      const filaments = [];
      for (let offset = 0;;) {
        const rows = unwrap(await stock().select(columns).eq('user_id', owner)
          .order('name').order('id').range(offset, offset + 99));
        if (!rows.length) return { filaments };
        filaments.push(...rows);
        offset += rows.length;
      }
    }
    if (path === 'filaments' && method === 'POST') {
      const { name, material, color, grams, status = 'in_use' } = body;
      const filament = unwrap(await stock().insert({ user_id: owner, name, material, color, grams, status })
        .select(columns).single());
      return { filament };
    }
    const id = /^filaments\/([a-f0-9-]{36})$/.exec(path)?.[1];
    if (id && method === 'PATCH') {
      const changes = { grams: body.grams };
      if (body.status !== undefined) changes.status = body.status;
      const filament = unwrap(await stock().update(changes)
        .eq('user_id', owner).eq('id', id).select(columns).maybeSingle());
      if (filament) return { filament };
    }
    if (id && method === 'DELETE') {
      const result = await stock().delete().eq('user_id', owner).eq('id', id).select('id').maybeSingle();
      if (result.error?.code === '42501') {
        throw new Error('A exclusão ainda precisa ser habilitada no Supabase com a migração de exclusão de filamentos.');
      }
      if (!unwrap(result)) {
        const existing = unwrap(await stock().select('id').eq('user_id', owner).eq('id', id).maybeSingle());
        if (existing) {
          throw new Error('O Supabase bloqueou a exclusão. Aplique a migração de exclusão de filamentos.');
        }
      }
      return {};
    }
    throw new Error('Filamento não encontrado.');
  }

  async function costCatalogRequest(path, method, body, owner) {
    const table = () => client.from('kroma_cost_catalog');
    if (path === 'cost-catalog' && method === 'GET') {
      const items = [];
      for (let offset = 0;;) {
        const rows = unwrap(await table().select('id,name,quantity,total_cents').eq('user_id', owner)
          .order('name').order('id').range(offset, offset + 99));
        if (!rows.length) return { items };
        items.push(...rows);
        offset += rows.length;
      }
    }
    if (path === 'cost-catalog' && method === 'POST') {
      const { name, quantity, total_cents } = body;
      unwrap(await table().insert({ user_id: owner, name, quantity, total_cents }));
      return {};
    }
    const id = /^cost-catalog\/([a-f0-9-]{36})$/.exec(path)?.[1];
    if (id && (method === 'PUT' || method === 'DELETE')) {
      const { name, quantity, total_cents } = body || {};
      const request = method === 'PUT' ? table().update({ name, quantity, total_cents }) : table().delete();
      if (unwrap(await request.eq('user_id', owner).eq('id', id).select('id').maybeSingle())) return {};
    }
    throw new Error('Custo cadastrado não encontrado.');
  }

  async function administrationRequest(path, method, body, owner) {
    const table = () => client.from('kroma_admin_records');
    const columns = 'id,kind,entry_date,name,amount_cents,unit_cost_cents,quantity,materials';
    const read = result => {
      if (result.error?.code === 'P0001') throw new Error(result.error.message);
      if (['42703','PGRST204'].includes(result.error?.code)) throw new Error('Execute a migração de Estoque no Supabase.');
      if (result.error?.code === 'PGRST205') {
        throw new Error('A tabela da Administração ainda precisa ser configurada no Supabase.');
      }
      return unwrap(result);
    };
    const monthPattern = '(\\d{4}-(?:0[1-9]|1[0-2]))';
    const period = new RegExp('^admin/' + monthPattern + '$').exec(path)?.[1];
    if (period && method === 'GET') {
      const [year, month] = period.split('-').map(Number);
      const end = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
      const records = [];
      for (let offset = 0;;) {
        const rows = read(await table().select(columns).eq('user_id', owner)
          .gte('entry_date', period + '-01').lt('entry_date', end)
          .order('entry_date', { ascending: false }).order('id').range(offset, offset + 99));
        if (!rows.length) return { records };
        records.push(...rows);
        offset += rows.length;
      }
    }
    const goalMonth = new RegExp('^admin/goal/' + monthPattern + '$').exec(path)?.[1];
    if (goalMonth && method === 'PUT') {
      read(await table().upsert({
        user_id: owner, id: 'goal-' + goalMonth, kind: 'goal',
        entry_date: goalMonth + '-01', name: 'Meta de faturamento',
        amount_cents: body.amount_cents, unit_cost_cents: 0, quantity: 1
      }, { onConflict: 'user_id,id' }));
      return {};
    }
    if (path === 'admin' && method === 'POST') {
      read(await table().insert({ ...body, user_id: owner, id: crypto.randomUUID() }));
      return {};
    }
    const id = /^admin\/([a-f0-9-]{36})$/.exec(path)?.[1];
    if (id && method === 'PUT') {
      const { kind, ...changes } = body;
      const updated = read(await table().update(changes).eq('user_id', owner).eq('id', id)
        .eq('kind', kind).select('id').maybeSingle());
      if (updated) return {};
    }
    if (id && method === 'DELETE') {
      const deleted = read(await table().delete().eq('user_id', owner).eq('id', id)
        .neq('kind', 'goal').select('id').maybeSingle());
      if (deleted) return {};
    }
    throw new Error('Lançamento não encontrado.');
  }

  return async function request(path, method, body, expectedUser) {
    if (path === 'forgot-password') {
      unwrap(await client.auth.resetPasswordForEmail(body.email.trim(), {
        redirectTo: location.origin + location.pathname
      }));
      return {};
    }
    if (path === 'recovery-account') {
      return recovery ? (await recovery.getUser()).data.user?.email : null;
    }
    if (path === 'reset-password') {
      if (!recovery) throw new Error('Solicite um novo link de recuperação.');
      unwrap(await recovery.updateUser({ password: body.password }));
      recovery = null;
      return {};
    }
    if (path === 'session') {
      const { data, error } = await client.auth.getUser();
      if (error?.name === 'AuthSessionMissingError') return { user: null };
      if (error) unwrap({ error });
      return { user: profile(data.user) };
    }
    if (path === 'register') {
      const name = body.name?.trim();
      if (!name) throw new Error('Informe seu nome.');
      const data = unwrap(await client.auth.signUp({
        email: body.email.trim(),
        password: body.password,
        options: { data: { name } }
      }));
      return { user: data.session ? profile(data.user) : null, confirmationRequired: !data.session };
    }
    if (path === 'login') {
      const data = unwrap(await client.auth.signInWithPassword({ email: body.email.trim(), password: body.password }));
      return { user: profile(data.user) };
    }
    if (path === 'logout') {
      unwrap(await client.auth.signOut({ scope: 'local' }));
      return {};
    }

    const { data } = await client.auth.getSession();
    const owner = data?.session?.user?.id;
    if (!owner || owner !== expectedUser?.id) {
      throw new Error('A sessão mudou ou terminou. Recarregue a página e entre novamente.');
    }
    if (path === 'filaments' || path.startsWith('filaments/')) return filamentRequest(path, method, body, owner);
    if (path === 'quote-folders') {
      if (method === 'PUT' || method === 'DELETE') {
        const result = await client.rpc('kroma_change_quote_folder', {
          old_name: body.from, new_name: method === 'DELETE' ? null : body.to, expected_owner: owner
        });
        if (result.error?.code === 'PGRST202') throw Error('A edição de pastas ainda precisa ser habilitada no Supabase.');
        if (result.error?.code === 'P0001') throw Error(result.error.message);
        if (result.error?.code === '23505') throw Error('Essa pasta já existe.');
        return unwrap(result);
      }
      const folders = client.from('kroma_quote_folders');
      const result = method === 'GET' ? await folders.select('name').eq('user_id', owner) :
        await folders.insert({ user_id: owner, name: body.name });
      if (result.error?.code === 'PGRST205') throw Error('Execute a migração de pastas de orçamentos no Supabase.');
      if (result.error?.code === '23505') throw Error('Já existe uma pasta com esse nome.');
      return { folders: (unwrap(result) || []).map(row => row.name) };
    }
    if (path === 'cost-profile') {
      const profiles = client.from('kroma_cost_profiles');
      const result = method === 'GET' ? await profiles.select('data').eq('user_id', owner).maybeSingle() :
        await profiles.upsert({ user_id: owner, data: body }, { onConflict: 'user_id' });
      if (result.error?.code === 'PGRST205') throw Error('Execute a migração de configuração de custos no Supabase.');
      return { profile: unwrap(result)?.data ?? null };
    }
    if (path === 'inventory' || path.startsWith('inventory/')) {
      const table = () => client.from('kroma_inventory');
      if (method === 'GET' && path.endsWith('/linked')) {
        const result = await client.rpc('kroma_inventory_linked', { item_id: path.split('/')[1] });
        if (result.error?.code === 'PGRST202') throw Error('Execute a migração de arquivamento do Estoque no Supabase.');
        return { linked: unwrap(result) };
      }
      if (method === 'GET') {
        const columns = path === 'inventory/options' ? 'id,name,quantity,archived' : 'id,name,quantity,description,photo,revision,archived';
        const items = [];
        for (;;) {
          const result = await table().select(columns).eq('user_id', owner).order('id').range(items.length, items.length + 49);
          if (result.error?.code === 'PGRST205') throw new Error('Execute a migração de Estoque no Supabase.');
          if (result.error?.code === '42703') throw Error('Execute a migração de arquivamento do Estoque no Supabase.');
          const rows = unwrap(result);
          items.push(...rows);
          if (rows.length < 50) return items;
        }
      }
      if (method === 'POST') return unwrap(await table().insert({ ...body, user_id: owner }));
      if (method === 'DELETE') {
        const result = await client.rpc('kroma_delete_inventory_item', {
          item_id: path.split('/')[1], expected_revision: body.revision, expected_owner: owner
        });
        if (result.error?.code === 'PGRST202') throw Error('A API não encontrou a função de excluir itens do estoque (PGRST202). Avise o administrador.');
        if (result.error?.code === '42501') throw Error('O banco recusou a permissão para excluir este item (42501). Avise o administrador.');
        if (result.error?.code === 'P0001') throw Error(result.error.message);
        return unwrap(result);
      }
      const updated = unwrap(await table().update({ ...body, revision: body.revision + 1 })
        .eq('user_id', owner).eq('id', path.split('/')[1]).eq('revision', body.revision).select('id').maybeSingle());
      if (!updated) throw Error('Saldo alterado. Atualize a lista e reabra o item.');
      return updated;
    }
    if (path === 'admin' || path.startsWith('admin/')) return administrationRequest(path, method, body, owner);
    if (path === 'products' || path.startsWith('products/')) {
      const table = () => client.from('kroma_products');
      if (method === 'GET') {
        const products = [];
        for (let offset = 0;; offset += 50) {
          const result = await table().select('id,data').eq('user_id', owner)
            .order('created_at', { ascending: false }).order('id').range(offset, offset + 49);
          if (result.error?.code === 'PGRST205') throw new Error('Execute a migração do Catálogo no Supabase.');
          const rows = unwrap(result);
          products.push(...rows);
          if (rows.length < 50) return products;
        }
      }
      if (method === 'POST') return unwrap(await table().insert({ user_id: owner, data: body }));
      const query = method === 'DELETE' ? table().delete() : table().update({ data: body });
      return unwrap(await query.eq('user_id', owner).eq('id', path.split('/')[1]).select('id').single());
    }
    if (path === 'orders' || path.startsWith('orders/')) return ordersRequest(path, method, body, owner);
    if (path === 'cost-catalog' || path.startsWith('cost-catalog/')) return costCatalogRequest(path, method, body, owner);
    if (path === 'calculations/import' && method === 'POST') {
      return { count: await importRows(owner, body.records) };
    }
    if (path === 'calculations' && method === 'GET') return { records: await list(owner) };
    if (path === 'calculations' && method === 'POST') {
      const row = { user_id: owner, id: crypto.randomUUID(), data: calculation(body) };
      return { record: record(unwrap(await table().insert(row).select(columns).single())) };
    }
    const id = /^calculations\/([a-z0-9-]{1,80})$/.exec(path)?.[1];
    if (id && method === 'PUT') {
      const row = unwrap(await table().update({ data: calculation(body), calculated_at: new Date().toISOString() })
        .eq('user_id', owner).eq('id', id).select(columns).maybeSingle());
      if (!row) throw new Error('Cálculo não encontrado.');
      return { record: record(row) };
    }
    if (id && method === 'DELETE') {
      const row = unwrap(await table().delete().eq('user_id', owner).eq('id', id).select('id').maybeSingle());
      if (!row) throw new Error('Cálculo não encontrado.');
      return {};
    }
    throw new Error('Operação não encontrada.');
  };

  async function ordersRequest(path, method, body, owner) {
    const table = () => client.from('kroma_orders');
    const columns = 'id,product,customer,reference,quantity,total_cents,stage,paid,created_at,revision,history';
    if (path === 'orders' && method === 'GET') {
      const orders = [];
      for (let offset = 0;; offset += 100) {
        const result = await table().select(columns).eq('user_id', owner)
          .order('created_at', { ascending: false }).order('id').range(offset, offset + 99);
        if (result.error?.code === 'PGRST205') throw new Error('Execute a migração de Pedidos no Supabase.');
        const rows = unwrap(result);
        orders.push(...rows);
        if (rows.length < 100) return { orders };
      }
    }
    if (path === 'orders' && method === 'POST') {
      const result = await table().insert(body).select(columns).single();
      return { order: unwrap(result) };
    }
    const id = /^orders\/([a-f0-9-]{36})$/.exec(path)?.[1];
    if (id && method === 'DELETE') {
      const result = await table().delete().eq('user_id', owner).eq('id', id)
        .eq('revision', body.revision).select('id').maybeSingle();
      if (result.error?.code === '42501') throw new Error('O banco recusou a permissão para excluir este pedido (42501). Avise o administrador.');
      if (!unwrap(result)) throw new Error('Pedido alterado ou sem permissão para excluir. Atualize a lista.');
      return { ok: true };
    }
    if (id && method === 'PUT') {
      const { revision, ...changes } = body;
      const result = await table().update(changes).eq('user_id', owner).eq('id', id)
        .eq('revision', revision).select(columns).maybeSingle();
      const order = unwrap(result);
      if (order) return { order };
      throw new Error('Este pedido mudou em outra aba. Atualize a lista antes de editar novamente.');
    }
    throw new Error('Operação de pedidos não encontrada.');
  }
}

