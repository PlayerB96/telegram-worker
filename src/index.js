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
        if (existente) return existente;

        const grupo = {
          chatId: realChatId,
          title,
          fechaAgregado: new Date().toISOString(),
          temas: {}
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
              temas: val.temas || {}
            });
          }
        }
        return grupos;
      }

      /* =========================
         REGISTRO DE TEMAS
      ==========================*/

      async function registrarTema(keyChatId, temaId, nombreTema = null) {
        const grupo = await getGrupoByKey(keyChatId);
        if (!grupo) return;

        if (!grupo.temas) grupo.temas = {};

        if (!grupo.temas[temaId]) {
          grupo.temas[temaId] = {
            temaId,
            nombre: nombreTema,
            ultimoMensaje: new Date().toISOString()
          };
        } else {
          grupo.temas[temaId].ultimoMensaje = new Date().toISOString();
          if (nombreTema) grupo.temas[temaId].nombre = nombreTema;
        }

        await guardarGrupoActualizado(keyChatId, grupo);
      }

      /* =========================
         MIGRACIÓN CHAT ID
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

      async function resolveRealChatId(keyChatId) {
        const grupo = await getGrupoByKey(keyChatId);
        return grupo?.chatId || keyChatId;
      }

      /* =========================
         TELEGRAM API
      ==========================*/

      async function sendMessage({ keyChatId, mensaje, threadId }) {
        const realChatId = await resolveRealChatId(keyChatId);

        const payload = {
          chat_id: realChatId,
          text: mensaje, parse_mode: "HTML"
        };

        if (threadId !== undefined && threadId !== null) payload.message_thread_id = threadId;

        const res = await fetch(
          `https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          }
        );

        const json = await res.json();

        if (!json.ok && json.parameters?.migrate_to_chat_id) {
          await handleMigration(keyChatId, json.parameters.migrate_to_chat_id);
          return await sendMessage({ keyChatId, mensaje, threadId });
        }

        return json;
      }

      async function sendImage({ keyChatId, url, caption, threadId }) {
        const realChatId = await resolveRealChatId(keyChatId);

        const payload = {
          chat_id: realChatId,
          photo: url , parse_mode: "HTML"
        };

        if (caption) payload.caption = caption;
        if (threadId !== undefined && threadId !== null) payload.message_thread_id = threadId;

        const res = await fetch(
          `https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          }
        );

        const json = await res.json();

        if (!json.ok && json.parameters?.migrate_to_chat_id) {
          await handleMigration(keyChatId, json.parameters.migrate_to_chat_id);
          return await sendImage({ keyChatId, url, caption, threadId });
        }

        return json;
      }

      /* =========================
         ENDPOINTS
      ==========================*/

      // 🔹 LISTAR GRUPOS
      if (path === "/grupos" && method === "GET") {
        const grupos = await getGrupos();
        return new Response(JSON.stringify({ status: "ok", grupos }, null, 2), {
          headers: { "Content-Type": "application/json" }
        });
      }

      // 🔹 ENVIAR TEXTO (GENERAL / TEMA)
      if (path === "/enviar_txt_notifi" && method === "POST") {
        const { chatId, mensaje, temaId } = await request.json();

        if (!chatId || !mensaje) {
          return new Response(
            JSON.stringify({ error: "chatId y mensaje son obligatorios" }),
            { status: 400 }
          );
        }

        const result = await sendMessage({
          keyChatId: chatId,
          mensaje,
          threadId: temaId || undefined
        });

        return new Response(
          JSON.stringify({
            status: "ok",
            enviadoA: temaId ? "tema" : "general",
            temaId: temaId || null,
            result
          }, null, 2),
          { headers: { "Content-Type": "application/json" } }
        );
      }

      // 🔹 ENVIAR IMÁGENES (GENERAL / TEMA)
      if (path === "/enviar_img_notifi" && method === "POST") {
        const { chatId, imageUrls, temaId } = await request.json();

        if (!chatId || !Array.isArray(imageUrls)) {
          return new Response(
            JSON.stringify({ error: "chatId e imageUrls son obligatorios" }),
            { status: 400 }
          );
        }

        const results = [];

        for (const item of imageUrls) {
          if (!item.imagen) continue;

          // Usar temaId del item individual, o el temaId global si existe
          const threadId = item.temaId !== undefined ? item.temaId : temaId;

          const json = await sendImage({
            keyChatId: chatId,
            url: item.imagen,
            caption: item.message || null,
            threadId: threadId !== undefined ? threadId : undefined
          });

          results.push(json);
        }

        return new Response(
          JSON.stringify({
            status: "ok",
            results
          }, null, 2),
          { headers: { "Content-Type": "application/json" } }
        );
      }

      // 🔹 WEBHOOK TELEGRAM
      if (path === "/webhook" && method === "POST") {
        const update = await request.json();
        console.log("UPDATE:", JSON.stringify(update));

        const msg = update.message;
        if (!msg) return new Response("ok");

        const chatId = msg.chat.id;
        const title = msg.chat.title || "Grupo sin nombre";

        await guardarGrupo(chatId, chatId, title);

        if (msg.is_topic_message && msg.message_thread_id) {
          let nombreTema = null;

          if (msg.reply_to_message?.forum_topic_created?.name) {
            nombreTema = msg.reply_to_message.forum_topic_created.name;
          }

          await registrarTema(chatId, msg.message_thread_id, nombreTema);
        }

        return new Response("ok");
      }

      return new Response("Not Found", { status: 404 });

    } catch (err) {
      console.error("Error interno:", err);
      return new Response(JSON.stringify({ error: "Error interno" }), { status: 500 });
    }
  }
};

export default index_default;
