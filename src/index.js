var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
var index_default = {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      /* =========================
         UTILIDADES KV
      ==========================*/

      async function getGrupoByKey(keyChatId) {
        return await env.GRUPO.get(keyChatId.toString(), { type: "json" });
      }

      async function guardarGrupo(keyChatId, realChatId, title) {
        const existente = await getGrupoByKey(keyChatId);

        // 🔁 No sobrescribir si ya existe
        if (existente) return existente;

        const grupo = {
          chatId: realChatId,
          title,
          fechaAgregado: new Date().toISOString(),
          temas: {} // 👈 NUEVO
        };

        await env.GRUPO.put(keyChatId.toString(), JSON.stringify(grupo));
        return grupo;
      }

      async function guardarGrupoActualizado(keyChatId, grupo) {
        await env.GRUPO.put(keyChatId.toString(), JSON.stringify(grupo));
      }

      async function getGrupos() {
        const list = await env.GRUPO.list();
        const grupos = [];

        for (const key of list.keys) {
          const val = await env.GRUPO.get(key.name, { type: "json" });
          if (val) {
            grupos.push({
              key: key.name,
              ...val,
              temas: val.temas || {} // 👈 BACKWARD SAFE
            });
          }
        }
        return grupos;
      }

      /* =========================
         REGISTRO DE TEMAS
      ==========================*/

      async function registrarTema(keyChatId, temaId) {
        const grupo = await getGrupoByKey(keyChatId);
        if (!grupo) return;

        if (!grupo.temas) grupo.temas = {};

        if (!grupo.temas[temaId]) {
          grupo.temas[temaId] = {
            temaId,
            ultimoMensaje: new Date().toISOString()
          };
        } else {
          grupo.temas[temaId].ultimoMensaje = new Date().toISOString();
        }

        await guardarGrupoActualizado(keyChatId, grupo);
      }

      /* =========================
         MIGRACIÓN DE CHAT ID
      ==========================*/

      async function handleMigration(keyChatId, newRealChatId) {
        const grupo = await getGrupoByKey(keyChatId);

        if (grupo) {
          grupo.chatId = newRealChatId;
          await guardarGrupoActualizado(keyChatId, grupo);
        } else {
          await guardarGrupo(keyChatId, newRealChatId, "Grupo migrado");
        }
      }

      /* =========================
         RESOLVER CHAT ID REAL
      ==========================*/

      async function resolveRealChatId(keyChatId) {
        const grupo = await getGrupoByKey(keyChatId);
        return grupo?.chatId || keyChatId;
      }

      /* =========================
         TELEGRAM API
      ==========================*/

      async function sendMessage({ keyChatId, mensaje, env }) {
        const realChatId = await resolveRealChatId(keyChatId);

        const res = await fetch(
          `https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: realChatId, text: mensaje })
          }
        );

        const json = await res.json();

        if (!json.ok && json.parameters?.migrate_to_chat_id) {
          await handleMigration(keyChatId, json.parameters.migrate_to_chat_id);
          return await sendMessage({ keyChatId, mensaje, env });
        }

        return json;
      }

      async function sendImage({ keyChatId, url, caption, env }) {
        const realChatId = await resolveRealChatId(keyChatId);

        const res = await fetch(
          `https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: realChatId,
              photo: url,
              caption: caption || ""
            })
          }
        );

        const json = await res.json();

        if (!json.ok && json.parameters?.migrate_to_chat_id) {
          await handleMigration(keyChatId, json.parameters.migrate_to_chat_id);
          return await sendImage({ keyChatId, url, caption, env });
        }

        return json;
      }

      /* =========================
         ENDPOINTS
      ==========================*/

      if (path === "/grupos" && method === "GET") {
        const grupos = await getGrupos();
        return new Response(JSON.stringify({ status: "ok", grupos }), {
          headers: { "Content-Type": "application/json" }
        });
      }

      if (path === "/enviar_txt_notifi" && method === "POST") {
        const { chatId, mensaje } = await request.json();
        if (!chatId || !mensaje) {
          return new Response(JSON.stringify({ error: "Datos inválidos" }), { status: 400 });
        }

        const result = await sendMessage({ keyChatId: chatId, mensaje, env });
        return new Response(JSON.stringify({ status: "ok", result }), {
          headers: { "Content-Type": "application/json" }
        });
      }

      if (path === "/enviar_img_notifi" && method === "POST") {
        const { chatId, imageUrls } = await request.json();
        if (!chatId || !Array.isArray(imageUrls)) {
          return new Response(JSON.stringify({ error: "Datos inválidos" }), { status: 400 });
        }

        const results = [];
        for (const { imagen, message } of imageUrls) {
          if (!imagen) continue;
          results.push(
            await sendImage({
              keyChatId: chatId,
              url: imagen,
              caption: message,
              env
            })
          );
        }

        return new Response(JSON.stringify({ status: "ok", results }), {
          headers: { "Content-Type": "application/json" }
        });
      }

      if (path === "/webhook" && method === "POST") {
        const update = await request.json();
        console.log("UPDATE:", JSON.stringify(update));

        return new Response("ok");
      }

      return new Response("Not Found", { status: 404 });

    } catch (err) {
      console.error("Error interno del Worker:", err);
      return new Response(JSON.stringify({ error: "Error interno" }), { status: 500 });
    }
  }
};

export { index_default as default };
