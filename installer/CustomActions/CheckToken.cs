using System;
using System.Net;
using System.Net.Http;
using System.Text;
using WixToolset.Dtf.WindowsInstaller;

namespace Guaitiq.Installer
{
    public static class CustomActions
    {
        // ── CA inmediata: comprobación de token desde la UI ──────────────────────
        // Se invoca desde el botón "Comprobar" de GqTokenDlg mediante DoAction.
        // Lee TOKEN y SERVER, llama a POST /v1/enroll/check y escribe
        // CHECK_OK ("1" / "") y CHECK_MSG (texto visible para el usuario).
        // Nunca escribe TOKEN en el log: TOKEN es Hidden en el MSI y no se pasa
        // a session.Log() en ningún momento.
        [CustomAction]
        public static ActionResult UICheckToken(Session session)
        {
            try
            {
                session.Log("UICheckToken: inicio");

                string token  = session["TOKEN"];
                string server = session["SERVER"];

                session.Log("UICheckToken: servidor=" + server
                    + " token_len=" + (token == null ? "null" : token.Length.ToString()));

                // Limpiar resultado anterior para evitar que un check exitoso
                // anterior aparezca como válido si el nuevo check falla.
                session["CHECK_OK"]  = "";
                session["CHECK_MSG"] = "";

                // ── Validaciones locales ────────────────────────────────────────
                if (string.IsNullOrWhiteSpace(token))
                {
                    session["CHECK_MSG"] = "Introduce un token de alta";
                    session.Log("UICheckToken: fin — token vacío");
                    return ActionResult.Success;
                }

                if (string.IsNullOrWhiteSpace(server))
                {
                    session["CHECK_MSG"] = "Introduce la dirección del servidor";
                    session.Log("UICheckToken: fin — servidor vacío");
                    return ActionResult.Success;
                }

                // http:// solo permitido para localhost (igual que el agente)
                if (server.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                {
                    bool isLocalhost =
                        server.StartsWith("http://localhost",  StringComparison.OrdinalIgnoreCase) ||
                        server.StartsWith("http://127.0.0.1",  StringComparison.OrdinalIgnoreCase) ||
                        server.StartsWith("http://[::1]",      StringComparison.OrdinalIgnoreCase);

                    if (!isLocalhost)
                    {
                        session["CHECK_MSG"] = "El servidor debe usar HTTPS (http:// solo está permitido para localhost)";
                        session.Log("UICheckToken: fin — http no localhost rechazado");
                        return ActionResult.Success;
                    }
                }
                else if (!server.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                {
                    session["CHECK_MSG"] = "La dirección del servidor debe empezar por https:// o http://localhost";
                    session.Log("UICheckToken: fin — esquema no válido");
                    return ActionResult.Success;
                }

                // ── Llamada HTTP ────────────────────────────────────────────────
                string url = server.TrimEnd('/') + "/v1/enroll/check";
                session.Log("UICheckToken: llamando " + url);

                // Forzar TLS 1.2 (mínimo aceptable; .NET 4.8 admite también 1.3)
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;

                using (var client = new HttpClient())
                {
                    client.Timeout = TimeSpan.FromSeconds(10);

                    // El token NO se pasa a session.Log() en ningún momento.
                    string body = string.Format(
                        "{{\"schema_version\":1,\"enrollment_token\":\"{0}\"}}",
                        EscapeJson(token));

                    using (var content = new StringContent(body, Encoding.UTF8, "application/json"))
                    {
                        var response = client.PostAsync(url, content).GetAwaiter().GetResult();
                        string responseBody = response.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                        int statusCode = (int)response.StatusCode;

                        session.Log("UICheckToken: HTTP " + statusCode);

                        switch (statusCode)
                        {
                            case 200:
                            {
                                string scope      = ExtractJsonString(responseBody, "scope");
                                string clientName = ExtractJsonString(responseBody, "client_name");
                                string siteName   = ExtractJsonString(responseBody, "site_name");

                                session.Log("UICheckToken: 200 scope=" + scope
                                    + " client=" + clientName + " site=" + siteName);

                                string msg;
                                switch (scope)
                                {
                                    case "site":
                                        msg = string.Format(
                                            "Token válido: cliente {0} · sede {1}",
                                            clientName, siteName);
                                        break;
                                    case "client":
                                        msg = string.Format(
                                            "Token válido: cliente {0} (la sede se asignará automáticamente)",
                                            clientName);
                                        break;
                                    default: // "organization"
                                        msg = "Token válido: el equipo quedará en Pendientes de asignar";
                                        break;
                                }

                                session["CHECK_OK"]  = "1";
                                session["CHECK_MSG"] = msg;
                                break;
                            }
                            case 401:
                                session["CHECK_MSG"] = "El token no es válido o ha sido revocado";
                                break;
                            case 429:
                                session["CHECK_MSG"] = "Demasiados intentos. Espera unos minutos y vuelve a probar";
                                break;
                            default:
                                session["CHECK_MSG"] = "No se puede conectar con el servidor. Comprueba la dirección y la conexión";
                                break;
                        }
                    }
                }

                session.Log("UICheckToken: fin — CHECK_OK=" + session["CHECK_OK"]
                    + " CHECK_MSG=" + session["CHECK_MSG"]);
            }
            catch (Exception ex)
            {
                session.Log("UICheckToken: excepción " + ex.GetType().Name + " — " + ex.Message);
                session["CHECK_MSG"] = "No se puede conectar con el servidor. Comprueba la dirección y la conexión";
            }

            return ActionResult.Success;
        }

        private static string EscapeJson(string value)
        {
            return value.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string ExtractJsonString(string json, string key)
        {
            string searchKey = "\"" + key + "\":";
            int idx = json.IndexOf(searchKey, StringComparison.Ordinal);
            if (idx < 0) return string.Empty;
            int start = idx + searchKey.Length;
            while (start < json.Length && json[start] == ' ') start++;
            if (start >= json.Length || json[start] != '"') return string.Empty;
            start++;
            int end = json.IndexOf('"', start);
            if (end < 0) return string.Empty;
            return json.Substring(start, end - start);
        }
    }
}
