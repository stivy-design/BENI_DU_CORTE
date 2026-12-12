const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

const clean = (value, max) => String(value ?? "").trim().slice(0, max);

function authorized(request, env) {
  const expected = env.ADMIN_PASSWORD;
  const supplied = (request.headers.get("authorization") || "").replace(/^Bearer\\s+/i, "");
  if (!expected || !supplied || supplied.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      if (url.pathname === "/admin" || url.pathname === "/admin/") return env.ASSETS.fetch(new Request(new URL("/admin.html", url), request));
      if (url.pathname === "/depoimento" || url.pathname === "/depoimento/") return env.ASSETS.fetch(new Request(new URL("/depoimento.html", url), request));
      return env.ASSETS.fetch(request);
    }

    if (!env.DB) return json({ error: "Banco de dados não configurado." }, 503);
    if (request.method === "GET" && url.pathname === "/api/depoimentos") {
      const { results } = await env.DB.prepare(
        "SELECT id, nome, nota, mensagem, criado_em FROM depoimentos WHERE status = 'aprovado' ORDER BY criado_em DESC LIMIT 30"
      ).all();
      return json({ depoimentos: results || [] });
    }

    if (request.method === "POST" && url.pathname === "/api/depoimentos") {
      let body;
      try { body = await request.json(); } catch { return json({ error: "Envie os dados em formato válido." }, 400); }
      const nome = clean(body.nome, 70) || "Cliente";
      const mensagem = clean(body.mensagem, 600);
      const nota = Number(body.nota);
      if (mensagem.length < 8 || !Number.isInteger(nota) || nota < 1 || nota > 5) {
        return json({ error: "Confira sua avaliação e escreva um depoimento com pelo menos 8 caracteres." }, 400);
      }
      await env.DB.prepare(
        "INSERT INTO depoimentos (nome, nota, mensagem, status) VALUES (?, ?, ?, 'pendente')"
      ).bind(nome, nota, mensagem).run();
      return json({ message: "Depoimento enviado para aprovação. Obrigado pela avaliação!" }, 201);
    }

    if (url.pathname.startsWith("/api/admin/")) {
      if (!authorized(request, env)) return json({ error: "Acesso não autorizado." }, 401);

      if (request.method === "GET" && url.pathname === "/api/admin/depoimentos") {
        const status = url.searchParams.get("status") || "pendente";
        if (!["pendente", "aprovado", "rejeitado"].includes(status)) return json({ error: "Filtro inválido." }, 400);
        const { results } = await env.DB.prepare(
          "SELECT id, nome, nota, mensagem, status, criado_em FROM depoimentos WHERE status = ? ORDER BY criado_em DESC LIMIT 100"
        ).bind(status).all();
        return json({ depoimentos: results || [] });
      }

      const match = url.pathname.match(/^\\/api\\/admin\\/depoimentos\\/(\\d+)$/);
      if (request.method === "PATCH" && match) {
        let body;
        try { body = await request.json(); } catch { return json({ error: "Dados inválidos." }, 400); }
        const status = body.status;
        if (!["aprovado", "rejeitado"].includes(status)) return json({ error: "Status inválido." }, 400);
        const result = await env.DB.prepare("UPDATE depoimentos SET status = ? WHERE id = ?")
          .bind(status, Number(match[1])).run();
        if (!result.meta?.changes) return json({ error: "Depoimento não encontrado." }, 404);
        return json({ message: status === "aprovado" ? "Depoimento aprovado." : "Depoimento rejeitado." });
      }
      return json({ error: "Rota administrativa não encontrada." }, 404);
    }

    return json({ error: "Rota não encontrada." }, 404);
  }
};