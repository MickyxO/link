// Ventanita nativa de Link en Windows (WPF, C# 5 / .NET Framework 4.8).
// Muestra a Link de cuerpo entero y el estado actual cuando se minimiza la terminal.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Win32;

namespace LinkVentanita
{
    internal sealed class OpcionPregunta
    {
        public string Etiqueta;
        public string Descripcion;
    }

    internal sealed class PreguntaPeticion
    {
        public string Pregunta;
        public List<OpcionPregunta> Opciones;
        public bool Varias;

        public PreguntaPeticion()
        {
            Pregunta = "";
            Opciones = new List<OpcionPregunta>();
            Varias = false;
        }
    }

    internal sealed class DatosPeticion
    {
        public string Id;
        public string Tipo;
        public string Cuerpo;
        public bool PuedeAprobar;
        public List<PreguntaPeticion> Preguntas;

        public DatosPeticion()
        {
            Id = "";
            Tipo = "";
            Cuerpo = "";
            PuedeAprobar = false;
            Preguntas = new List<PreguntaPeticion>();
        }
    }

    internal sealed class DestinoMensaje
    {
        public string Id;
        public string Nombre;
    }

    internal sealed class SugeridaMensaje
    {
        public string Sesion;
        public string Boton;
        public string Texto;
    }

    internal sealed class DatosMensaje
    {
        public List<DestinoMensaje> Destinos;
        public SugeridaMensaje Sugerida;

        public DatosMensaje()
        {
            Destinos = new List<DestinoMensaje>();
            Sugerida = null;
        }
    }

    internal sealed class DatosEstado
    {
        public string Animacion;
        public string Nombre;
        public string Titulo;
        public string Detalle;
        public string Meta;
        public bool Atencion;
        public DatosPeticion Peticion;
        public DatosMensaje Mensaje;

        public DatosEstado()
        {
            Animacion = "reposo";
            Nombre = "";
            Titulo = "Todo bien por aquí";
            Detalle = "";
            Meta = "";
            Atencion = false;
            Peticion = null;
            Mensaje = null;
        }

        public DatosEstado ClonarConMeta(string nuevaMeta)
        {
            DatosEstado d = new DatosEstado();
            d.Animacion = Animacion;
            d.Nombre = Nombre;
            d.Titulo = Titulo;
            d.Detalle = Detalle;
            d.Meta = nuevaMeta ?? "";
            d.Atencion = Atencion;
            d.Peticion = Peticion;
            d.Mensaje = Mensaje;
            return d;
        }

        public static DatosEstado SinConexion()
        {
            DatosEstado d = new DatosEstado();
            d.Animacion = "mareado";
            d.Nombre = "";
            d.Titulo = "Perdí la conexión";
            d.Detalle = "El panel de Link no responde.";
            d.Meta = "";
            d.Atencion = false;
            d.Peticion = null;
            d.Mensaje = null;
            return d;
        }

        public static DatosEstado DesdeJson(string json)
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            Dictionary<string, object> obj = ser.Deserialize<Dictionary<string, object>>(json);
            return DesdeDiccionario(obj);
        }

        public static DatosEstado DesdeDiccionario(Dictionary<string, object> obj)
        {
            if (obj == null) return new DatosEstado();

            DatosEstado d = new DatosEstado();
            d.Animacion = LeerTexto(obj, "animacion", "reposo");
            if (d.Animacion.Length == 0) d.Animacion = "reposo";
            d.Nombre = LeerTexto(obj, "nombre", "");
            d.Titulo = LeerTexto(obj, "titulo", "");
            d.Detalle = LeerTexto(obj, "detalle", "");
            d.Meta = LeerTexto(obj, "meta", "");
            d.Atencion = LeerBool(obj, "atencion", false);
            d.Peticion = LeerPeticion(obj);
            d.Mensaje = LeerMensaje(obj);
            return d;
        }

        private static DatosPeticion LeerPeticion(Dictionary<string, object> obj)
        {
            object crudo;
            if (!obj.TryGetValue("peticion", out crudo) || crudo == null) return null;
            Dictionary<string, object> p = crudo as Dictionary<string, object>;
            if (p == null) return null;

            string id = LeerTexto(p, "id", "");
            string tipo = LeerTexto(p, "tipo", "");
            if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(tipo)) return null;

            DatosPeticion res = new DatosPeticion();
            res.Id = id;
            res.Tipo = tipo;
            res.Cuerpo = LeerTexto(p, "cuerpo", "");
            res.PuedeAprobar = LeerBool(p, "puedeAprobar", false);

            object crudoPreg;
            if (p.TryGetValue("preguntas", out crudoPreg) && crudoPreg != null)
            {
                IEnumerable lista = crudoPreg as IEnumerable;
                if (lista != null && !(crudoPreg is string))
                {
                    foreach (object item in lista)
                    {
                        Dictionary<string, object> pregObj = item as Dictionary<string, object>;
                        if (pregObj == null) continue;
                        PreguntaPeticion preg = new PreguntaPeticion();
                        preg.Pregunta = LeerTexto(pregObj, "pregunta", "");
                        preg.Varias = LeerBool(pregObj, "varias", false);

                        object crudoOpc;
                        if (pregObj.TryGetValue("opciones", out crudoOpc) && crudoOpc != null)
                        {
                            IEnumerable listaOpc = crudoOpc as IEnumerable;
                            if (listaOpc != null && !(crudoOpc is string))
                            {
                                foreach (object itemOpc in listaOpc)
                                {
                                    Dictionary<string, object> opcObj = itemOpc as Dictionary<string, object>;
                                    if (opcObj == null) continue;
                                    OpcionPregunta opc = new OpcionPregunta();
                                    opc.Etiqueta = LeerTexto(opcObj, "etiqueta", "");
                                    opc.Descripcion = LeerTexto(opcObj, "descripcion", "");
                                    if (!string.IsNullOrEmpty(opc.Etiqueta))
                                    {
                                        preg.Opciones.Add(opc);
                                    }
                                }
                            }
                        }

                        if (!string.IsNullOrEmpty(preg.Pregunta))
                        {
                            res.Preguntas.Add(preg);
                        }
                    }
                }
            }

            if (string.Equals(res.Tipo, "pregunta", StringComparison.OrdinalIgnoreCase) && res.Preguntas.Count == 0)
            {
                return null;
            }
            return res;
        }

        private static DatosMensaje LeerMensaje(Dictionary<string, object> obj)
        {
            object crudo;
            if (!obj.TryGetValue("mensaje", out crudo) || crudo == null) return null;
            Dictionary<string, object> m = crudo as Dictionary<string, object>;
            if (m == null) return null;

            DatosMensaje res = new DatosMensaje();

            object crudoDest;
            if (m.TryGetValue("destinos", out crudoDest) && crudoDest != null)
            {
                IEnumerable lista = crudoDest as IEnumerable;
                if (lista != null && !(crudoDest is string))
                {
                    foreach (object item in lista)
                    {
                        Dictionary<string, object> dObj = item as Dictionary<string, object>;
                        if (dObj == null) continue;
                        DestinoMensaje dest = new DestinoMensaje();
                        dest.Id = LeerTexto(dObj, "id", "");
                        dest.Nombre = LeerTexto(dObj, "nombre", "");
                        if (!string.IsNullOrEmpty(dest.Id))
                        {
                            if (string.IsNullOrEmpty(dest.Nombre)) dest.Nombre = dest.Id;
                            res.Destinos.Add(dest);
                        }
                    }
                }
            }

            object crudoSug;
            if (m.TryGetValue("sugerida", out crudoSug) && crudoSug != null)
            {
                Dictionary<string, object> sObj = crudoSug as Dictionary<string, object>;
                if (sObj != null)
                {
                    SugeridaMensaje sug = new SugeridaMensaje();
                    sug.Sesion = LeerTexto(sObj, "sesion", "");
                    sug.Boton = LeerTexto(sObj, "boton", "");
                    sug.Texto = LeerTexto(sObj, "texto", "");
                    if (!string.IsNullOrEmpty(sug.Sesion) && !string.IsNullOrEmpty(sug.Boton) && !string.IsNullOrEmpty(sug.Texto))
                    {
                        res.Sugerida = sug;
                    }
                }
            }

            if (res.Destinos.Count == 0 && res.Sugerida == null) return null;
            return res;
        }

        public static string LeerTexto(Dictionary<string, object> obj, string clave, string porDefecto)
        {
            object val;
            if (!obj.TryGetValue(clave, out val) || val == null) return porDefecto;
            string s = val as string;
            return s != null ? s : val.ToString();
        }

        public static bool LeerBool(Dictionary<string, object> obj, string clave, bool porDefecto)
        {
            object val;
            if (!obj.TryGetValue(clave, out val) || val == null) return porDefecto;
            if (val is bool) return (bool)val;
            return porDefecto;
        }
    }

    internal sealed class DatosSesion
    {
        public string Id;
        public string Nombre;
        public string Ventana;
        public DatosEstado Datos;

        public static DatosSesion DesdeDiccionario(Dictionary<string, object> obj)
        {
            if (obj == null) return null;
            string id = DatosEstado.LeerTexto(obj, "id", "").Trim();
            if (string.IsNullOrEmpty(id)) return null;

            DatosSesion s = new DatosSesion();
            s.Id = id;
            s.Nombre = DatosEstado.LeerTexto(obj, "nombre", "");

            object crudoVentana;
            if (obj.TryGetValue("ventana", out crudoVentana) && crudoVentana != null)
            {
                string v = crudoVentana.ToString().Trim();
                s.Ventana = v.Length > 0 ? v : null;
            }
            else
            {
                s.Ventana = null;
            }

            object crudoDatos;
            Dictionary<string, object> datosObj = null;
            if (obj.TryGetValue("datos", out crudoDatos) && crudoDatos != null)
            {
                datosObj = crudoDatos as Dictionary<string, object>;
            }
            s.Datos = DatosEstado.DesdeDiccionario(datosObj);
            if (string.IsNullOrEmpty(s.Datos.Nombre) && !string.IsNullOrEmpty(s.Nombre))
            {
                s.Datos.Nombre = s.Nombre;
            }
            return s;
        }
    }

    internal sealed class RespuestaPanel
    {
        public List<DatosSesion> Sesiones;
        public DatosEstado Global;

        public RespuestaPanel()
        {
            Sesiones = new List<DatosSesion>();
            Global = new DatosEstado();
        }

        public static RespuestaPanel DesdeJson(string json)
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            Dictionary<string, object> obj = ser.Deserialize<Dictionary<string, object>>(json);
            RespuestaPanel res = new RespuestaPanel();
            if (obj == null) return res;

            res.Global = DatosEstado.DesdeDiccionario(obj);

            object crudoSes;
            if (obj.TryGetValue("sesiones", out crudoSes) && crudoSes != null)
            {
                IEnumerable lista = crudoSes as IEnumerable;
                if (lista != null && !(crudoSes is string))
                {
                    foreach (object item in lista)
                    {
                        Dictionary<string, object> sObj = item as Dictionary<string, object>;
                        DatosSesion ses = DatosSesion.DesdeDiccionario(sObj);
                        if (ses != null) res.Sesiones.Add(ses);
                    }
                }
            }
            return res;
        }
    }

    internal static class ReglasVisibilidad
    {
        // Decisión pura por ventana de terminal:
        // Sale si esa terminal está minimizada, tiene al menos una sesión de Claude
        // y el usuario no la ocultó. Al volver a abrirla se limpia el ocultamiento.
        public static bool DebeMostrarseVentana(bool minimizada, bool tieneClaude, bool ocultadaPorUsuario, out bool limpiarOcultamiento)
        {
            if (!minimizada)
            {
                limpiarOcultamiento = true;
                return false;
            }
            limpiarOcultamiento = false;
            if (!tieneClaude) return false;
            return !ocultadaPorUsuario;
        }
    }

    internal static class ReglasCompacta
    {
        // Una ventanita encogida solo se abre sola cuando llega una petición nueva
        // (permiso o pregunta con un id no visto antes mientras la ventanita está visible).
        public static bool DebeAbrirPorPeticion(bool compacta, DatosPeticion peticion, HashSet<string> peticionesVistas)
        {
            if (peticion == null || string.IsNullOrEmpty(peticion.Id)) return false;
            bool esPermiso = string.Equals(peticion.Tipo, "permiso", StringComparison.OrdinalIgnoreCase);
            bool esPregunta = string.Equals(peticion.Tipo, "pregunta", StringComparison.OrdinalIgnoreCase) &&
                peticion.Preguntas != null && peticion.Preguntas.Count > 0;
            if (!esPermiso && !esPregunta) return false;
            bool esNueva = peticionesVistas != null ? peticionesVistas.Add(peticion.Id) : true;
            return compacta && esNueva;
        }
    }

    internal static class ReglasSesiones
    {
        public static bool EsAnimacionActiva(string animacion)
        {
            if (string.IsNullOrEmpty(animacion)) return false;
            return string.Equals(animacion, "pensando", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(animacion, "trabajando", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(animacion, "afinando", StringComparison.OrdinalIgnoreCase);
        }

        // Elige qué sesión mostrar cuando una misma ventana de terminal tiene varias pestañas.
        // No cambia de sesión mientras la actual está bloqueada por interacción o tiene petición sin contestar.
        public static DatosSesion ElegirSesion(IList<DatosSesion> sesionesVentana, string sesionActualId, bool bloqueadaPorInteraccion)
        {
            if (sesionesVentana == null || sesionesVentana.Count == 0) return null;

            DatosSesion actual = null;
            if (!string.IsNullOrEmpty(sesionActualId))
            {
                for (int i = 0; i < sesionesVentana.Count; i++)
                {
                    if (string.Equals(sesionesVentana[i].Id, sesionActualId, StringComparison.OrdinalIgnoreCase))
                    {
                        actual = sesionesVentana[i];
                        break;
                    }
                }
            }

            if (actual != null)
            {
                bool tienePeticionActual = actual.Datos != null && actual.Datos.Peticion != null;
                if (bloqueadaPorInteraccion || tienePeticionActual)
                {
                    return actual;
                }
            }

            for (int i = 0; i < sesionesVentana.Count; i++)
            {
                if (sesionesVentana[i].Datos != null && sesionesVentana[i].Datos.Peticion != null)
                {
                    return sesionesVentana[i];
                }
            }
            for (int i = 0; i < sesionesVentana.Count; i++)
            {
                if (sesionesVentana[i].Datos != null && sesionesVentana[i].Datos.Atencion)
                {
                    return sesionesVentana[i];
                }
            }
            for (int i = 0; i < sesionesVentana.Count; i++)
            {
                if (sesionesVentana[i].Datos != null && EsAnimacionActiva(sesionesVentana[i].Datos.Animacion))
                {
                    return sesionesVentana[i];
                }
            }
            return sesionesVentana[0];
        }

        public static string AgregarConteoSesiones(string meta, int totalSesiones)
        {
            string baseMeta = meta ?? "";
            if (totalSesiones <= 1) return baseMeta;
            string sufijo = string.Format(CultureInfo.InvariantCulture, "{0} sesiones en esta ventana", totalSesiones);
            if (string.IsNullOrEmpty(baseMeta)) return sufijo;
            return baseMeta + " · " + sufijo;
        }
    }

    internal static class ReglasPosicion
    {
        public const double Margen = 12.0;
        public const double DesfaseEncime = 24.0;
        private const double Eps = 0.01;

        // Decide si el desplazamiento desde donde se presionó ya cuenta como arrastre.
        public static bool EsArrastre(double deltaX, double deltaY, double umbralX, double umbralY)
        {
            if (double.IsNaN(deltaX) || double.IsNaN(deltaY)) return false;
            double ux = umbralX < 0 ? 0 : umbralX;
            double uy = umbralY < 0 ? 0 : umbralY;
            return Math.Abs(deltaX) >= ux || Math.Abs(deltaY) >= uy;
        }

        // Ajusta un rectángulo para que quede completo dentro del área de trabajo.
        // Si es más alto que el área, se respeta el borde superior (y el izquierdo si es más ancho).
        public static Point AjustarDentroDeArea(double x, double y, double ancho, double alto, Rect area)
        {
            if (area.IsEmpty) return new Point(x, y);

            double nx = x;
            if (nx + ancho > area.Right) nx = area.Right - ancho;
            if (nx < area.Left) nx = area.Left;

            double ny = y;
            if (ny + alto > area.Bottom) ny = area.Bottom - alto;
            if (ny < area.Top) ny = area.Top;

            return new Point(nx, ny);
        }

        public static Point[] Repartir(IList<Size> tamanos, double derecha, double abajo, Rect area)
        {
            return Repartir(tamanos, derecha, abajo, area, null);
        }

        public static Point[] Repartir(IList<Size> tamanos, double derecha, double abajo, Rect area, IList<Rect> obstaculos)
        {
            if (tamanos == null || tamanos.Count == 0) return new Point[0];

            Point[] resultado = new Point[tamanos.Count];
            List<Rect> ocupadas = new List<Rect>();
            if (obstaculos != null)
            {
                for (int i = 0; i < obstaculos.Count; i++)
                {
                    ocupadas.Add(obstaculos[i]);
                }
            }

            double w0 = Math.Max(0, tamanos[0].Width);
            double h0 = Math.Max(0, tamanos[0].Height);
            Point p0 = AjustarDentroDeArea(derecha - w0, abajo - h0, w0, h0, area);
            resultado[0] = p0;
            ocupadas.Add(new Rect(p0.X, p0.Y, w0, h0));

            double centroPrimera = p0.X + (w0 / 2.0);
            double centroArea = area.Left + (area.Width / 2.0);
            bool haciaIzquierda = centroPrimera >= centroArea;

            double filaAbajo = p0.Y + h0;
            double filaArriba = p0.Y;
            double cursorX = haciaIzquierda ? p0.X : (p0.X + w0);
            double maxAbajo = p0.Y + h0;
            int encimadas = 0;

            for (int i = 1; i < tamanos.Count; i++)
            {
                double w = Math.Max(0, tamanos[i].Width);
                double h = Math.Max(0, tamanos[i].Height);
                Point pos;

                // 1) Intenta en la fila actual, a 12 px y alineada por abajo.
                double xFilaActual = haciaIzquierda ? (cursorX - Margen - w) : (cursorX + Margen);
                if (IntentarEnFila(xFilaActual, filaAbajo, w, h, haciaIzquierda, area, ocupadas, out pos))
                {
                    resultado[i] = pos;
                    ocupadas.Add(new Rect(pos.X, pos.Y, w, h));
                    cursorX = haciaIzquierda ? pos.X : (pos.X + w);
                    if (pos.Y < filaArriba) filaArriba = pos.Y;
                    if (pos.Y + h > maxAbajo) maxAbajo = pos.Y + h;
                    continue;
                }

                double xInicioFila = haciaIzquierda
                    ? (Math.Min(p0.X + w0, area.Right) - w)
                    : Math.Max(p0.X, area.Left);

                // 2) Nueva fila arriba de la más alta de la fila actual.
                double abajoArriba = filaArriba - Margen;
                if (IntentarEnFila(xInicioFila, abajoArriba, w, h, haciaIzquierda, area, ocupadas, out pos))
                {
                    resultado[i] = pos;
                    ocupadas.Add(new Rect(pos.X, pos.Y, w, h));
                    filaAbajo = pos.Y + h;
                    filaArriba = pos.Y;
                    cursorX = haciaIzquierda ? pos.X : (pos.X + w);
                    if (pos.Y + h > maxAbajo) maxAbajo = pos.Y + h;
                    continue;
                }

                // 3) Si no cabe arriba, nueva fila abajo.
                double abajoDebajo = maxAbajo + Margen + h;
                if (IntentarEnFila(xInicioFila, abajoDebajo, w, h, haciaIzquierda, area, ocupadas, out pos))
                {
                    resultado[i] = pos;
                    ocupadas.Add(new Rect(pos.X, pos.Y, w, h));
                    filaAbajo = pos.Y + h;
                    filaArriba = pos.Y;
                    cursorX = haciaIzquierda ? pos.X : (pos.X + w);
                    if (pos.Y + h > maxAbajo) maxAbajo = pos.Y + h;
                    continue;
                }

                // 4) Si de plano no caben más, se permite encimar desde el inicio con 24 px de desfase.
                encimadas++;
                double dx = (haciaIzquierda ? -1.0 : 1.0) * DesfaseEncime * encimadas;
                double dy = -DesfaseEncime * encimadas;
                pos = AjustarDentroDeArea(p0.X + dx, p0.Y + dy, w, h, area);
                resultado[i] = pos;
                ocupadas.Add(new Rect(pos.X, pos.Y, w, h));
            }

            return resultado;
        }

        private static bool IntentarEnFila(
            double xInicial,
            double yAbajo,
            double w,
            double h,
            bool haciaIzquierda,
            Rect area,
            List<Rect> ocupadas,
            out Point posicion)
        {
            posicion = new Point(0, 0);
            if (area.IsEmpty) return false;

            double y = yAbajo - h;
            if (y < area.Top - Eps || (y + h) > area.Bottom + Eps) return false;

            double x = xInicial;
            int pasos = 0;
            while (pasos < 64)
            {
                pasos++;
                if (x < area.Left - Eps || (x + w) > area.Right + Eps) return false;

                bool choca = false;
                Rect obstaculo = Rect.Empty;
                for (int j = 0; j < ocupadas.Count; j++)
                {
                    Rect r = ocupadas[j];
                    if (x < r.Right - Eps && (x + w) > r.Left + Eps &&
                        y < r.Bottom - Eps && (y + h) > r.Top + Eps)
                    {
                        choca = true;
                        obstaculo = r;
                        break;
                    }
                }

                if (!choca)
                {
                    posicion = new Point(x, y);
                    return true;
                }

                double siguienteX = haciaIzquierda ? (obstaculo.Left - Margen - w) : (obstaculo.Right + Margen);
                if (haciaIzquierda && siguienteX >= x - Eps) return false;
                if (!haciaIzquierda && siguienteX <= x + Eps) return false;
                x = siguienteX;
            }

            return false;
        }
    }

    internal static class ReglasConsola
    {
        private const char CaracterPrompt = '\u276F'; // ❯
        private const char CaracterLinea = '\u2500';  // ─

        private static bool EmpiezaCon(string fila, char c)
        {
            return !string.IsNullOrEmpty(fila) && fila[0] == c;
        }

        // Comprueba antes de escribir que el cursor esté en un campo vacío de Claude:
        // la fila del cursor empieza con ❯ en col 0, la de arriba con ─, y cursor en col 2.
        // Devuelve null si está listo, o el motivo ("ocupada" | "borrador").
        public static string RevisarAntesDeEscribir(string[] filas, int cursorFila, int cursorColumna)
        {
            if (filas == null || filas.Length == 0) return "ocupada";
            if (cursorFila < 1 || cursorFila >= filas.Length) return "ocupada";
            if (cursorColumna < 0) return "ocupada";

            string filaActual = filas[cursorFila];
            string filaArriba = filas[cursorFila - 1];

            if (!EmpiezaCon(filaActual, CaracterPrompt) || !EmpiezaCon(filaArriba, CaracterLinea))
            {
                return "ocupada";
            }

            if (cursorColumna != 2)
            {
                return "borrador";
            }

            return null;
        }

        // Comprueba antes de mandar Enter que no apareció un diálogo:
        // existe una fila que empieza con ❯ en col 0 y el cursor está en ella o más abajo,
        // antes de la siguiente fila de ─. Devuelve null si está bien, o "ocupada".
        public static string RevisarAntesDeEnter(string[] filas, int cursorFila, int cursorColumna)
        {
            if (filas == null || filas.Length == 0) return "ocupada";
            if (cursorFila < 0 || cursorFila >= filas.Length) return "ocupada";
            if (cursorColumna < 0) return "ocupada";

            if (EmpiezaCon(filas[cursorFila], CaracterLinea)) return "ocupada";

            for (int r = cursorFila; r >= 0; r--)
            {
                if (EmpiezaCon(filas[r], CaracterPrompt))
                {
                    return null;
                }
                if (EmpiezaCon(filas[r], CaracterLinea))
                {
                    return "ocupada";
                }
            }

            return "ocupada";
        }

        // Si la última palabra empieza con @, se agrega un espacio antes del Enter.
        public static bool NecesitaEspacioAntesDeEnter(string texto)
        {
            if (string.IsNullOrEmpty(texto)) return false;
            if (char.IsWhiteSpace(texto[texto.Length - 1])) return false;

            int i = texto.Length - 1;
            while (i >= 0 && !char.IsWhiteSpace(texto[i]))
            {
                i--;
            }
            int inicioPalabra = i + 1;
            return inicioPalabra < texto.Length && texto[inicioPalabra] == '@';
        }
    }

    internal static class Win32
    {
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        public const int GWL_EXSTYLE = -20;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_NOACTIVATE = 0x08000000;
        public const int WM_MOUSEACTIVATE = 0x0021;
        public const int MA_NOACTIVATE = 3;
        public const int SW_RESTORE = 9;
        public const uint MONITOR_DEFAULTTONEAREST = 2;

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromRect(ref RECT lprc, uint dwFlags);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        public const uint GENERIC_READ = 0x80000000;
        public const uint GENERIC_WRITE = 0x40000000;
        public const uint FILE_SHARE_READ = 0x00000001;
        public const uint FILE_SHARE_WRITE = 0x00000002;
        public const uint OPEN_EXISTING = 3;
        public const ushort KEY_EVENT = 0x0001;
        public static readonly IntPtr INVALID_HANDLE_VALUE = new IntPtr(-1);

        [StructLayout(LayoutKind.Sequential)]
        public struct COORD
        {
            public short X;
            public short Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct SMALL_RECT
        {
            public short Left;
            public short Top;
            public short Right;
            public short Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct CONSOLE_SCREEN_BUFFER_INFO
        {
            public COORD dwSize;
            public COORD dwCursorPosition;
            public ushort wAttributes;
            public SMALL_RECT srWindow;
            public COORD dwMaximumWindowSize;
        }

        [StructLayout(LayoutKind.Explicit, Size = 20)]
        public struct INPUT_RECORD
        {
            [FieldOffset(0)]
            public ushort EventType;
            [FieldOffset(4)]
            public int bKeyDown;
            [FieldOffset(8)]
            public ushort wRepeatCount;
            [FieldOffset(10)]
            public ushort wVirtualKeyCode;
            [FieldOffset(12)]
            public ushort wVirtualScanCode;
            [FieldOffset(14)]
            public ushort UnicodeChar;
            [FieldOffset(16)]
            public uint dwControlKeyState;
        }

        public const uint GA_ROOTOWNER = 3;

        public delegate bool ConsoleCtrlDelegate(uint ctrlType);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetConsoleCtrlHandler(ConsoleCtrlDelegate handler, [MarshalAs(UnmanagedType.Bool)] bool add);

        [DllImport("kernel32.dll")]
        public static extern IntPtr GetConsoleWindow();

        [DllImport("user32.dll")]
        public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool FreeConsole();

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool AttachConsole(uint dwProcessId);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr CreateFile(
            string lpFileName,
            uint dwDesiredAccess,
            uint dwShareMode,
            IntPtr lpSecurityAttributes,
            uint dwCreationDisposition,
            uint dwFlagsAndAttributes,
            IntPtr hTemplateFile);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool CloseHandle(IntPtr hObject);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetConsoleScreenBufferInfo(
            IntPtr hConsoleOutput,
            out CONSOLE_SCREEN_BUFFER_INFO lpConsoleScreenBufferInfo);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool ReadConsoleOutputCharacter(
            IntPtr hConsoleOutput,
            [Out] StringBuilder lpCharacter,
            uint nLength,
            COORD dwReadCoord,
            out uint lpNumberOfCharsRead);

        [DllImport("kernel32.dll", EntryPoint = "WriteConsoleInputW", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool WriteConsoleInput(
            IntPtr hConsoleInput,
            [In] INPUT_RECORD[] lpBuffer,
            uint nLength,
            out uint lpNumberOfEventsWritten);
    }

    internal static class EscritorConsola
    {
        public static string EscribirEnProceso(int pid, string texto)
        {
            if (pid <= 0) return "otro-proceso";

            try
            {
                using (Process proc = Process.GetProcessById(pid))
                {
                    if (!string.Equals(proc.ProcessName, "claude", StringComparison.OrdinalIgnoreCase))
                    {
                        return "otro-proceso";
                    }
                }
            }
            catch
            {
                return "otro-proceso";
            }

            string limpio = LimpiarSaltos(texto ?? "");

            Win32.FreeConsole();
            if (!Win32.AttachConsole((uint)pid))
            {
                return "sin-consola";
            }

            IntPtr hIn = Win32.INVALID_HANDLE_VALUE;
            IntPtr hOut = Win32.INVALID_HANDLE_VALUE;
            try
            {
                hIn = Win32.CreateFile(
                    "CONIN$",
                    Win32.GENERIC_READ | Win32.GENERIC_WRITE,
                    Win32.FILE_SHARE_READ | Win32.FILE_SHARE_WRITE,
                    IntPtr.Zero,
                    Win32.OPEN_EXISTING,
                    0,
                    IntPtr.Zero);
                hOut = Win32.CreateFile(
                    "CONOUT$",
                    Win32.GENERIC_READ | Win32.GENERIC_WRITE,
                    Win32.FILE_SHARE_READ | Win32.FILE_SHARE_WRITE,
                    IntPtr.Zero,
                    Win32.OPEN_EXISTING,
                    0,
                    IntPtr.Zero);

                if (hIn == Win32.INVALID_HANDLE_VALUE || hOut == Win32.INVALID_HANDLE_VALUE)
                {
                    return "sin-consola";
                }

                string[] filas;
                int cursorFila;
                int cursorColumna;
                if (!LeerBuffer(hOut, out filas, out cursorFila, out cursorColumna))
                {
                    return "sin-consola";
                }

                string motivo = ReglasConsola.RevisarAntesDeEscribir(filas, cursorFila, cursorColumna);
                if (motivo != null)
                {
                    return motivo;
                }

                if (!EscribirTexto(hIn, limpio))
                {
                    return "sin-consola";
                }

                Thread.Sleep(300);

                string[] filasDespues;
                int cursorFilaDespues;
                int cursorColumnaDespues;
                if (!LeerBuffer(hOut, out filasDespues, out cursorFilaDespues, out cursorColumnaDespues))
                {
                    return "ocupada";
                }

                string motivoDespues = ReglasConsola.RevisarAntesDeEnter(filasDespues, cursorFilaDespues, cursorColumnaDespues);
                if (motivoDespues != null)
                {
                    return motivoDespues;
                }

                if (ReglasConsola.NecesitaEspacioAntesDeEnter(limpio))
                {
                    if (!EscribirTecla(hIn, 0, ' '))
                    {
                        return "sin-consola";
                    }
                }

                if (!EscribirTecla(hIn, 13, (char)13))
                {
                    return "sin-consola";
                }

                return null;
            }
            finally
            {
                if (hIn != Win32.INVALID_HANDLE_VALUE) Win32.CloseHandle(hIn);
                if (hOut != Win32.INVALID_HANDLE_VALUE) Win32.CloseHandle(hOut);
                Win32.FreeConsole();
            }
        }

        private static string LimpiarSaltos(string texto)
        {
            if (texto.IndexOf('\r') < 0 && texto.IndexOf('\n') < 0) return texto;
            string s = texto.Replace("\r\n", " ").Replace('\r', ' ').Replace('\n', ' ');
            return s;
        }

        private static bool LeerBuffer(IntPtr hOut, out string[] filas, out int cursorFila, out int cursorColumna)
        {
            filas = null;
            cursorFila = -1;
            cursorColumna = -1;

            Win32.CONSOLE_SCREEN_BUFFER_INFO csbi;
            if (!Win32.GetConsoleScreenBufferInfo(hOut, out csbi))
            {
                return false;
            }

            int ancho = csbi.dwSize.X;
            int alto = csbi.dwSize.Y;
            if (ancho <= 0 || alto <= 0) return false;

            int curY = csbi.dwCursorPosition.Y;
            int curX = csbi.dwCursorPosition.X;
            int inicio = Math.Max(0, Math.Min((int)csbi.srWindow.Top, curY - 40));
            if (inicio > curY - 1 && curY > 0) inicio = curY - 1;
            int fin = Math.Min(alto - 1, Math.Max((int)csbi.srWindow.Bottom, curY));
            if (fin < inicio) return false;

            int cantidad = fin - inicio + 1;
            filas = new string[cantidad];
            StringBuilder sb = new StringBuilder(ancho + 1);

            for (int i = 0; i < cantidad; i++)
            {
                sb.Length = 0;
                Win32.COORD coord = new Win32.COORD();
                coord.X = 0;
                coord.Y = (short)(inicio + i);
                uint leidos;
                if (Win32.ReadConsoleOutputCharacter(hOut, sb, (uint)ancho, coord, out leidos))
                {
                    int len = Math.Min((int)leidos, sb.Length);
                    filas[i] = sb.ToString(0, len);
                }
                else
                {
                    filas[i] = "";
                }
            }

            cursorFila = curY - inicio;
            cursorColumna = curX;
            return true;
        }

        private static bool EscribirTexto(IntPtr hIn, string texto)
        {
            if (string.IsNullOrEmpty(texto)) return true;

            const int tamLote = 32;
            int pos = 0;
            while (pos < texto.Length)
            {
                int n = Math.Min(tamLote, texto.Length - pos);
                Win32.INPUT_RECORD[] registros = new Win32.INPUT_RECORD[n * 2];
                for (int i = 0; i < n; i++)
                {
                    ushort ch = (ushort)texto[pos + i];
                    registros[i * 2] = CrearEventoTecla(true, 0, ch);
                    registros[i * 2 + 1] = CrearEventoTecla(false, 0, ch);
                }
                uint escritos;
                if (!Win32.WriteConsoleInput(hIn, registros, (uint)registros.Length, out escritos))
                {
                    return false;
                }
                pos += n;
            }
            return true;
        }

        private static bool EscribirTecla(IntPtr hIn, ushort vk, char ch)
        {
            Win32.INPUT_RECORD[] registros = new Win32.INPUT_RECORD[2];
            registros[0] = CrearEventoTecla(true, vk, (ushort)ch);
            registros[1] = CrearEventoTecla(false, vk, (ushort)ch);
            uint escritos;
            return Win32.WriteConsoleInput(hIn, registros, 2, out escritos);
        }

        private static Win32.INPUT_RECORD CrearEventoTecla(bool presionada, ushort vk, ushort ch)
        {
            Win32.INPUT_RECORD rec = new Win32.INPUT_RECORD();
            rec.EventType = Win32.KEY_EVENT;
            rec.bKeyDown = presionada ? 1 : 0;
            rec.wRepeatCount = 1;
            rec.wVirtualKeyCode = vk;
            rec.wVirtualScanCode = 0;
            rec.UnicodeChar = ch;
            rec.dwControlKeyState = 0;
            return rec;
        }
    }

    internal sealed class RepositorioCuadros
    {
        public const int Ancho = 184;
        public const int Alto = 120;
        public const int PixelesPorCuadro = Ancho * Alto;
        public const int BytesPorCuadro = PixelesPorCuadro / 2;

        private readonly string carpetaCuadros;
        private readonly Dictionary<string, byte[]> cache = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        public readonly FontFamily FuenteUi;
        public readonly FontFamily FuenteTitulo;
        public readonly BitmapImage IconoLink;

        public RepositorioCuadros(string carpetaRecursos)
        {
            carpetaCuadros = System.IO.Path.Combine(carpetaRecursos ?? "", "cuadros");
            FuenteUi = new FontFamily("Segoe UI");
            FuenteTitulo = CargarFuenteTitulo(carpetaRecursos, FuenteUi);
            IconoLink = CargarIcono(carpetaRecursos);
        }

        public byte[] Obtener(string animacion)
        {
            string limpio = LimpiarNombre(animacion);
            byte[] datos = CargarUno(limpio);
            if (datos != null) return datos;
            if (!string.Equals(limpio, "reposo", StringComparison.OrdinalIgnoreCase))
            {
                return CargarUno("reposo");
            }
            return null;
        }

        private byte[] CargarUno(string nombre)
        {
            if (string.IsNullOrEmpty(nombre)) return null;
            byte[] enCache;
            if (cache.TryGetValue(nombre, out enCache))
            {
                return enCache;
            }

            byte[] resultado = null;
            try
            {
                string ruta = System.IO.Path.Combine(carpetaCuadros, nombre + ".bin");
                if (File.Exists(ruta))
                {
                    byte[] bytes = File.ReadAllBytes(ruta);
                    if (bytes.Length >= BytesPorCuadro && (bytes.Length % BytesPorCuadro) == 0)
                    {
                        resultado = bytes;
                    }
                }
            }
            catch
            {
                resultado = null;
            }
            cache[nombre] = resultado;
            return resultado;
        }

        private static FontFamily CargarFuenteTitulo(string carpetaRecursos, FontFamily respaldo)
        {
            try
            {
                if (string.IsNullOrEmpty(carpetaRecursos)) return respaldo;
                string rutaTtf = System.IO.Path.Combine(carpetaRecursos, "jersey-10.ttf");
                if (!File.Exists(rutaTtf)) return respaldo;

                string dirCompleto = System.IO.Path.GetFullPath(carpetaRecursos);
                if (!dirCompleto.EndsWith(System.IO.Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal))
                {
                    dirCompleto += System.IO.Path.DirectorySeparatorChar;
                }
                Uri uriDir = new Uri(dirCompleto, UriKind.Absolute);
                ICollection<FontFamily> familias = Fonts.GetFontFamilies(uriDir);
                FontFamily primera = null;
                foreach (FontFamily fam in familias)
                {
                    if (primera == null) primera = fam;
                    if (fam.Source != null && fam.Source.IndexOf("Jersey 10", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        return fam;
                    }
                }
                if (primera != null) return primera;
            }
            catch
            {
                // Si la letra no está o no se puede leer, se usa Segoe UI.
            }
            return respaldo;
        }

        private static BitmapImage CargarIcono(string carpetaRecursos)
        {
            try
            {
                if (string.IsNullOrEmpty(carpetaRecursos)) return null;
                string ruta = System.IO.Path.Combine(carpetaRecursos, "icono-192.png");
                if (!File.Exists(ruta)) return null;

                byte[] bytes = File.ReadAllBytes(ruta);
                BitmapImage img = new BitmapImage();
                using (MemoryStream ms = new MemoryStream(bytes))
                {
                    img.BeginInit();
                    img.CacheOption = BitmapCacheOption.OnLoad;
                    img.StreamSource = ms;
                    img.EndInit();
                }
                img.Freeze();
                return img;
            }
            catch
            {
                return null;
            }
        }

        private static string LimpiarNombre(string nombre)
        {
            if (string.IsNullOrEmpty(nombre)) return "reposo";
            StringBuilder sb = new StringBuilder(nombre.Length);
            for (int i = 0; i < nombre.Length; i++)
            {
                char c = nombre[i];
                if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-')
                {
                    sb.Append(c);
                }
                else if (c >= 'A' && c <= 'Z')
                {
                    sb.Append(char.ToLowerInvariant(c));
                }
            }
            return sb.Length > 0 ? sb.ToString() : "reposo";
        }
    }

    internal sealed class VistaVentanita
    {
        private static readonly byte[,] PaletaBgra = new byte[,]
        {
            { 0x00, 0x00, 0x00, 0x00 }, // 0: transparente
            { 0x0E, 0x0E, 0x0E, 0xFF }, // 1: #0E0E0E
            { 0xCB, 0xE0, 0xEE, 0xFF }, // 2: #EEE0CB
            { 0x2A, 0x57, 0xDA, 0xFF }, // 3: #DA572A
            { 0x7B, 0x83, 0x88, 0xFF }, // 4: #88837B
        };

        private readonly SolidColorBrush pincelFondo = CrearPincel(0x16, 0x15, 0x13);
        private readonly SolidColorBrush pincelFondoCampo = CrearPincel(0x0E, 0x0E, 0x0E);
        private readonly SolidColorBrush pincelAlto = CrearPincel(0x1F, 0x1D, 0x1A);
        private readonly SolidColorBrush pincelBorde = CrearPincel(0x37, 0x33, 0x2D);
        private readonly SolidColorBrush pincelAtencion = CrearPincel(0xDA, 0x57, 0x2A);
        private readonly SolidColorBrush pincelBarraHover = CrearPincel(0xB8, 0x46, 0x1F);
        private readonly SolidColorBrush pincelCerrarHover = CrearPincel(0xF0, 0x74, 0x3F);
        private readonly SolidColorBrush pincelTexto = CrearPincel(0xEE, 0xE0, 0xCB);
        private readonly SolidColorBrush pincelTextoOscuro = CrearPincel(0x0E, 0x0E, 0x0E);
        private readonly SolidColorBrush pincelSec = CrearPincel(0xA8, 0xA1, 0x96);

        public const double AnchoTarjeta = 260;
        public const double AltoBarra = 32;

        private readonly RepositorioCuadros cuadros;
        private readonly WriteableBitmap bitmap;
        private readonly byte[] pixelesBgra = new byte[RepositorioCuadros.PixelesPorCuadro * 4];
        private readonly FontFamily fuenteUi;
        private readonly bool modoCaptura;

        public readonly Grid Raiz;
        public readonly Border Tarjeta;
        public readonly Border Barra;
        public readonly Image ImagenLink;
        private readonly StackPanel cuerpoTarjeta;
        private readonly Border btnEncoger;
        private readonly System.Windows.Shapes.Path iconoEncoger;
        private readonly Border btnAbrirTerminal;
        private readonly System.Windows.Shapes.Path iconoAbrirTerminal;
        private readonly Border btnOcultar;
        private readonly System.Windows.Shapes.Path iconoOcultar;
        private readonly Geometry geomEncoger;
        private readonly Geometry geomAbrir;
        private readonly Border lineaSeparadora;
        private readonly TextBlock txtNombre;
        private readonly TextBlock txtTitulo;
        private readonly TextBlock txtDetalle;
        private readonly TextBlock txtMeta;
        private bool escenaVisible = true;
        private bool compacta;

        // Sección permiso
        private readonly StackPanel panelPermiso;
        private readonly Border cajaCuerpo;
        private readonly ScrollViewer scrollCuerpo;
        private readonly TextBlock txtCuerpo;
        private readonly Border btnSi;
        private readonly TextBlock txtBtnSi;
        private readonly Border btnNo;
        private readonly TextBlock txtBtnNo;
        private readonly TextBlock txtErrorPeticion;

        // Sección pregunta
        private readonly StackPanel panelPregunta;
        private readonly TextBlock txtPregunta;
        private readonly StackPanel listaOpciones;
        private readonly Border btnListo;
        private readonly TextBlock txtBtnListo;
        private readonly Border bordeOtraRespuesta;
        private readonly TextBox txtOtraRespuesta;
        private readonly TextBlock phOtraRespuesta;
        private readonly TextBlock txtErrorPregunta;

        // Sección mensaje
        private readonly StackPanel panelMensaje;
        private readonly Border btnSugerida;
        private readonly TextBlock txtBtnSugerida;
        private readonly Border bordeMensaje;
        private readonly TextBox txtMensaje;
        private readonly TextBlock phMensaje;
        private readonly Border btnDestino;
        private readonly TextBlock txtDestino;
        private readonly TextBlock txtEstadoMensaje;

        // Estado de animación
        private string animacionActual = "";
        private byte[] cuadrosActuales;
        private int totalCuadros;
        private int indiceCuadro;

        // Estado de petición y protección contra clics por accidente
        private DatosPeticion peticionActual;
        private string peticionIdActual;
        private string textoMetaOriginal = "";
        private bool cuerpoLeido = true;
        private bool esperandoMedidaCuerpo;
        private bool enviandoRespuesta;
        private bool enEnfriamiento;
        private DateTime enfriamientoHasta = DateTime.MinValue;
        private readonly DispatcherTimer timerEnfriamiento;
        private Border botonPresionado;
        private string idAlPresionar;

        // Estado de pregunta
        private int indicePregunta;
        private readonly Dictionary<string, string> respuestasAcumuladas = new Dictionary<string, string>();
        private readonly HashSet<int> seleccionadasVarias = new HashSet<int>();
        private readonly List<Border> botonesOpciones = new List<Border>();

        // Estado de mensaje
        private DatosMensaje mensajeActual;
        private readonly List<DestinoMensaje> destinosActuales = new List<DestinoMensaje>();
        private string destinoElegidoId;
        private string destinoElegidoNombre;
        private bool enviandoMensaje;
        private string claveSugeridaActual;
        private bool enEnfriamientoSugerida;
        private DateTime enfriamientoSugeridaHasta = DateTime.MinValue;
        private bool sugeridaPresionada;
        private string claveSugeridaAlPresionar;
        private bool enEnfriamientoBarra;
        private DateTime enfriamientoBarraHasta = DateTime.MinValue;
        private Border botonBarraPresionado;
        private readonly DispatcherTimer timerEstadoMensaje;

        // Callbacks hacia VentanaLink
        public Action<string, string> AlResponderPermiso;
        public Action<string, Dictionary<string, string>> AlResponderPreguntas;
        public Action AlAbrirTerminal;
        public Action AlOcultar;
        public Action<bool> AlCambiarCompacta;
        public Action<string, string, bool> AlEnviarMensaje;
        public Action<TextBox> AlPedirFocoCampo;
        public Action AlSoltarFocoCampo;

        public bool EstaCompacta
        {
            get { return compacta; }
        }

        public bool TienePeticionActiva
        {
            get { return peticionActual != null; }
        }

        public bool TieneBorrador
        {
            get
            {
                return !string.IsNullOrEmpty(txtMensaje.Text) ||
                    !string.IsNullOrEmpty(txtOtraRespuesta.Text);
            }
        }

        public bool EstaEnviando
        {
            get { return enviandoRespuesta || enviandoMensaje; }
        }

        public bool EstaBloqueadaParaCambioSesion
        {
            get
            {
                return TieneCampoEnfocado() || TieneBorrador || EstaEnviando || TienePeticionActiva;
            }
        }

        public string TextoBotonSi
        {
            get { return txtBtnSi.Text ?? ""; }
        }

        public bool BotonSiActivo
        {
            get { return EstaBotonPeticionActivo(btnSi); }
        }

        public VistaVentanita(string carpetaRecursos)
            : this(new RepositorioCuadros(carpetaRecursos), false)
        {
        }

        public VistaVentanita(string carpetaRecursos, bool modoCaptura)
            : this(new RepositorioCuadros(carpetaRecursos), modoCaptura)
        {
        }

        public VistaVentanita(RepositorioCuadros cuadrosCompartidos, bool modoCaptura)
        {
            this.modoCaptura = modoCaptura;
            cuadros = cuadrosCompartidos ?? new RepositorioCuadros("");
            bitmap = new WriteableBitmap(RepositorioCuadros.Ancho, RepositorioCuadros.Alto, 96, 96, PixelFormats.Bgra32, null);

            fuenteUi = cuadros.FuenteUi;
            FontFamily fuenteTitulo = cuadros.FuenteTitulo;

            Raiz = new Grid();
            Raiz.Width = AnchoTarjeta;
            Raiz.MaxWidth = AnchoTarjeta;
            Raiz.Background = Brushes.Transparent;
            Raiz.SnapsToDevicePixels = true;
            Raiz.UseLayoutRounding = true;

            Tarjeta = new Border();
            Tarjeta.Width = AnchoTarjeta;
            Tarjeta.MaxWidth = AnchoTarjeta;
            Tarjeta.HorizontalAlignment = HorizontalAlignment.Left;
            Tarjeta.VerticalAlignment = VerticalAlignment.Top;
            Tarjeta.Background = pincelFondo;
            Tarjeta.BorderBrush = pincelBorde;
            Tarjeta.BorderThickness = new Thickness(2);
            Tarjeta.CornerRadius = new CornerRadius(4);

            StackPanel contenido = new StackPanel();

            Barra = new Border();
            Barra.Height = AltoBarra;
            Barra.Background = pincelAtencion;
            Barra.HorizontalAlignment = HorizontalAlignment.Stretch;
            Barra.CornerRadius = new CornerRadius(2, 2, 0, 0);
            Barra.Cursor = Cursors.Arrow;
            Barra.SnapsToDevicePixels = true;

            Grid contenidoBarra = new Grid();
            contenidoBarra.HorizontalAlignment = HorizontalAlignment.Stretch;
            contenidoBarra.VerticalAlignment = VerticalAlignment.Stretch;

            if (cuadros.IconoLink != null)
            {
                Image iconoLink = new Image();
                iconoLink.Width = 18;
                iconoLink.Height = 18;
                iconoLink.Margin = new Thickness(8, 0, 0, 0);
                iconoLink.HorizontalAlignment = HorizontalAlignment.Left;
                iconoLink.VerticalAlignment = VerticalAlignment.Center;
                iconoLink.Stretch = Stretch.Uniform;
                iconoLink.Source = cuadros.IconoLink;
                iconoLink.IsHitTestVisible = false;
                RenderOptions.SetBitmapScalingMode(iconoLink, BitmapScalingMode.NearestNeighbor);
                contenidoBarra.Children.Add(iconoLink);
            }

            geomEncoger = Geometry.Parse("M 0,5 L 10,5");
            geomEncoger.Freeze();
            geomAbrir = Geometry.Parse("M 1,7.5 L 5,2.5 L 9,7.5");
            geomAbrir.Freeze();
            Geometry geomTerminal = Geometry.Parse("M 1,1 L 9,1 L 9,9 L 1,9 Z");
            geomTerminal.Freeze();
            Geometry geomOcultar = Geometry.Parse("M 1,1 L 9,9 M 9,1 L 1,9");
            geomOcultar.Freeze();

            StackPanel botonesBarra = new StackPanel();
            botonesBarra.Orientation = Orientation.Horizontal;
            botonesBarra.HorizontalAlignment = HorizontalAlignment.Right;
            botonesBarra.VerticalAlignment = VerticalAlignment.Stretch;

            btnEncoger = CrearBotonBarra(geomEncoger, "Encoger", out iconoEncoger);
            btnAbrirTerminal = CrearBotonBarra(geomTerminal, "Abrir la terminal", out iconoAbrirTerminal);
            btnOcultar = CrearBotonBarra(geomOcultar, "Ocultar", out iconoOcultar);
            btnOcultar.CornerRadius = new CornerRadius(0, 2, 0, 0);

            ConectarBotonBarra(btnEncoger, delegate
            {
                EstablecerCompacta(!compacta);
            });
            ConectarBotonBarra(btnAbrirTerminal, delegate
            {
                if (AlAbrirTerminal != null) AlAbrirTerminal();
            });
            ConectarBotonBarra(btnOcultar, delegate
            {
                if (AlOcultar != null) AlOcultar();
            });

            botonesBarra.Children.Add(btnEncoger);
            botonesBarra.Children.Add(btnAbrirTerminal);
            botonesBarra.Children.Add(btnOcultar);

            contenidoBarra.Children.Add(botonesBarra);
            Barra.Child = contenidoBarra;

            cuerpoTarjeta = new StackPanel();
            cuerpoTarjeta.Background = Brushes.Transparent;
            cuerpoTarjeta.Cursor = Cursors.Hand;
            cuerpoTarjeta.ToolTip = "Clic para abrir la terminal. Arrastra para moverla.";

            ImagenLink = new Image();
            ImagenLink.Width = RepositorioCuadros.Ancho;
            ImagenLink.Height = RepositorioCuadros.Alto;
            ImagenLink.HorizontalAlignment = HorizontalAlignment.Center;
            ImagenLink.VerticalAlignment = VerticalAlignment.Top;
            ImagenLink.Margin = new Thickness(0, 4, 0, 0);
            ImagenLink.Stretch = Stretch.Fill;
            ImagenLink.Source = bitmap;
            RenderOptions.SetBitmapScalingMode(ImagenLink, BitmapScalingMode.NearestNeighbor);

            lineaSeparadora = new Border();
            lineaSeparadora.Height = 2;
            lineaSeparadora.Background = pincelBorde;
            lineaSeparadora.HorizontalAlignment = HorizontalAlignment.Stretch;

            StackPanel textos = new StackPanel();
            textos.Margin = new Thickness(14, 10, 14, 14);

            txtNombre = new TextBlock();
            txtNombre.FontFamily = fuenteUi;
            txtNombre.FontSize = 13;
            txtNombre.FontWeight = FontWeights.Normal;
            txtNombre.Foreground = pincelSec;
            txtNombre.TextWrapping = TextWrapping.Wrap;
            txtNombre.TextTrimming = TextTrimming.CharacterEllipsis;
            txtNombre.LineHeight = 17;
            txtNombre.LineStackingStrategy = LineStackingStrategy.BlockLineHeight;
            txtNombre.MaxHeight = 34;
            txtNombre.Margin = new Thickness(0, 0, 0, 2);
            txtNombre.Visibility = Visibility.Collapsed;

            txtTitulo = new TextBlock();
            txtTitulo.FontFamily = fuenteTitulo;
            txtTitulo.FontSize = 24;
            txtTitulo.Foreground = pincelTexto;
            txtTitulo.TextWrapping = TextWrapping.Wrap;
            txtTitulo.LineHeight = 26;
            txtTitulo.LineStackingStrategy = LineStackingStrategy.BlockLineHeight;

            txtDetalle = new TextBlock();
            txtDetalle.FontFamily = fuenteUi;
            txtDetalle.FontSize = 14;
            txtDetalle.Foreground = pincelTexto;
            txtDetalle.TextWrapping = TextWrapping.Wrap;
            txtDetalle.Margin = new Thickness(0, 4, 0, 0);

            // --- Panel Permiso (debajo de detalle y antes de meta) ---
            panelPermiso = new StackPanel();
            panelPermiso.Visibility = Visibility.Collapsed;
            panelPermiso.Margin = new Thickness(0, 8, 0, 0);
            panelPermiso.Cursor = Cursors.Arrow;

            cajaCuerpo = new Border();
            cajaCuerpo.Background = pincelFondoCampo;
            cajaCuerpo.BorderBrush = pincelBorde;
            cajaCuerpo.BorderThickness = new Thickness(1);
            cajaCuerpo.CornerRadius = new CornerRadius(2);
            cajaCuerpo.MaxHeight = 160;
            cajaCuerpo.Margin = new Thickness(0, 0, 0, 10);

            scrollCuerpo = new ScrollViewer();
            scrollCuerpo.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            scrollCuerpo.HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled;
            scrollCuerpo.Focusable = false;
            scrollCuerpo.PanningMode = PanningMode.VerticalOnly;
            AplicarEstiloScrollDiscreto(scrollCuerpo);

            txtCuerpo = new TextBlock();
            txtCuerpo.FontFamily = new FontFamily("Consolas");
            txtCuerpo.FontSize = 13;
            txtCuerpo.Foreground = pincelTexto;
            txtCuerpo.Padding = new Thickness(8);
            txtCuerpo.TextWrapping = TextWrapping.Wrap;

            scrollCuerpo.Content = txtCuerpo;
            scrollCuerpo.ScrollChanged += AlCambiarScrollCuerpo;
            scrollCuerpo.PreviewMouseWheel += delegate(object s, MouseWheelEventArgs e)
            {
                scrollCuerpo.ScrollToVerticalOffset(scrollCuerpo.VerticalOffset - (e.Delta / 3.0));
                e.Handled = true;
            };
            cajaCuerpo.Child = scrollCuerpo;

            Grid filaBotonesPermiso = new Grid();
            filaBotonesPermiso.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            filaBotonesPermiso.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(8) });
            filaBotonesPermiso.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            btnSi = CrearBotonBase(pincelAtencion, pincelAtencion, pincelTextoOscuro, "Sí, esta vez", out txtBtnSi);
            btnSi.MinHeight = 36;
            btnSi.Padding = new Thickness(6, 4, 6, 4);
            Grid.SetColumn(btnSi, 0);

            btnNo = CrearBotonBase(pincelFondo, pincelBorde, pincelTexto, "No", out txtBtnNo);
            btnNo.MinHeight = 36;
            btnNo.MinWidth = 52;
            btnNo.Padding = new Thickness(14, 4, 14, 4);
            Grid.SetColumn(btnNo, 2);

            ConectarBotonPeticion(btnSi, delegate(string id)
            {
                if (peticionActual == null) return;
                if (!peticionActual.PuedeAprobar)
                {
                    if (AlAbrirTerminal != null) AlAbrirTerminal();
                    return;
                }
                if (!cuerpoLeido) return;
                EnviarRespuestaPermiso(id, "si");
            }, true);

            ConectarBotonPeticion(btnNo, delegate(string id)
            {
                EnviarRespuestaPermiso(id, "no");
            }, false);

            filaBotonesPermiso.Children.Add(btnSi);
            filaBotonesPermiso.Children.Add(btnNo);

            txtErrorPeticion = CrearTextoAviso();

            panelPermiso.Children.Add(cajaCuerpo);
            panelPermiso.Children.Add(filaBotonesPermiso);
            panelPermiso.Children.Add(txtErrorPeticion);

            // --- Panel Pregunta (debajo de detalle y antes de meta) ---
            panelPregunta = new StackPanel();
            panelPregunta.Visibility = Visibility.Collapsed;
            panelPregunta.Margin = new Thickness(0, 8, 0, 0);
            panelPregunta.Cursor = Cursors.Arrow;

            txtPregunta = new TextBlock();
            txtPregunta.FontFamily = fuenteUi;
            txtPregunta.FontSize = 14;
            txtPregunta.FontWeight = FontWeights.SemiBold;
            txtPregunta.Foreground = pincelTexto;
            txtPregunta.TextWrapping = TextWrapping.Wrap;
            txtPregunta.Margin = new Thickness(0, 0, 0, 8);

            listaOpciones = new StackPanel();

            btnListo = CrearBotonBase(pincelAtencion, pincelAtencion, pincelTextoOscuro, "Listo", out txtBtnListo);
            btnListo.Height = 36;
            btnListo.Margin = new Thickness(0, 8, 0, 0);
            btnListo.Visibility = Visibility.Collapsed;
            ConectarBotonPeticion(btnListo, delegate(string id)
            {
                ConfirmarSeleccionVarias(id);
            }, false);

            bordeOtraRespuesta = CrearCampoTexto(
                "Otra respuesta y Enter",
                out txtOtraRespuesta,
                out phOtraRespuesta);
            bordeOtraRespuesta.Margin = new Thickness(0, 8, 0, 0);
            ConectarCampoTexto(bordeOtraRespuesta, txtOtraRespuesta, phOtraRespuesta,
                delegate { EnviarOtraRespuesta(); },
                delegate
                {
                    txtOtraRespuesta.Text = "";
                    if (AlSoltarFocoCampo != null) AlSoltarFocoCampo();
                });

            txtErrorPregunta = CrearTextoAviso();

            panelPregunta.Children.Add(txtPregunta);
            panelPregunta.Children.Add(listaOpciones);
            panelPregunta.Children.Add(btnListo);
            panelPregunta.Children.Add(bordeOtraRespuesta);
            panelPregunta.Children.Add(txtErrorPregunta);

            // --- Meta ---
            txtMeta = new TextBlock();
            txtMeta.FontFamily = fuenteUi;
            txtMeta.FontSize = 13;
            txtMeta.Foreground = pincelSec;
            txtMeta.TextWrapping = TextWrapping.Wrap;
            txtMeta.Margin = new Thickness(0, 8, 0, 0);

            // --- Panel Mensaje (debajo de meta) ---
            panelMensaje = new StackPanel();
            panelMensaje.Visibility = Visibility.Collapsed;
            panelMensaje.Margin = new Thickness(0, 10, 0, 0);
            panelMensaje.Cursor = Cursors.Arrow;

            btnSugerida = CrearBotonBase(pincelAtencion, pincelAtencion, pincelTextoOscuro, "", out txtBtnSugerida);
            btnSugerida.MinHeight = 36;
            btnSugerida.Padding = new Thickness(10, 6, 10, 6);
            btnSugerida.Margin = new Thickness(0, 0, 0, 8);
            btnSugerida.Visibility = Visibility.Collapsed;
            ConectarBotonSugerida(btnSugerida);

            bordeMensaje = CrearCampoTexto(
                "Escribe qué sigue y Enter",
                out txtMensaje,
                out phMensaje);
            ConectarCampoTexto(bordeMensaje, txtMensaje, phMensaje,
                delegate { EnviarMensajeEscrito(); },
                delegate
                {
                    txtMensaje.Text = "";
                    MostrarEstadoMensaje("", false);
                    if (AlSoltarFocoCampo != null) AlSoltarFocoCampo();
                });

            btnDestino = new Border();
            btnDestino.Background = Brushes.Transparent;
            btnDestino.Margin = new Thickness(0, 6, 0, 0);
            btnDestino.Focusable = false;

            txtDestino = new TextBlock();
            txtDestino.FontFamily = fuenteUi;
            txtDestino.FontSize = 12;
            txtDestino.Foreground = pincelSec;
            txtDestino.TextTrimming = TextTrimming.CharacterEllipsis;
            txtDestino.TextWrapping = TextWrapping.NoWrap;
            btnDestino.Child = txtDestino;

            btnDestino.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
            };
            btnDestino.MouseLeftButtonUp += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                CambiarDestinoSiguiente();
            };

            txtEstadoMensaje = CrearTextoAviso();

            panelMensaje.Children.Add(btnSugerida);
            panelMensaje.Children.Add(bordeMensaje);
            panelMensaje.Children.Add(btnDestino);
            panelMensaje.Children.Add(txtEstadoMensaje);

            textos.Children.Add(txtNombre);
            textos.Children.Add(txtTitulo);
            textos.Children.Add(txtDetalle);
            textos.Children.Add(panelPermiso);
            textos.Children.Add(panelPregunta);
            textos.Children.Add(txtMeta);
            textos.Children.Add(panelMensaje);

            cuerpoTarjeta.Children.Add(ImagenLink);
            cuerpoTarjeta.Children.Add(lineaSeparadora);
            cuerpoTarjeta.Children.Add(textos);

            contenido.Children.Add(Barra);
            contenido.Children.Add(cuerpoTarjeta);
            Tarjeta.Child = contenido;

            Raiz.Children.Add(Tarjeta);

            timerEnfriamiento = new DispatcherTimer();
            timerEnfriamiento.Interval = TimeSpan.FromMilliseconds(50);
            timerEnfriamiento.Tick += delegate
            {
                DateTime ahora = DateTime.UtcNow;
                if (enEnfriamiento && ahora >= enfriamientoHasta)
                {
                    enEnfriamiento = false;
                    ActualizarEstadoBotonesPeticion();
                }
                if (enEnfriamientoSugerida && ahora >= enfriamientoSugeridaHasta)
                {
                    enEnfriamientoSugerida = false;
                    ActualizarEstadoBotonesMensaje();
                }
                if (enEnfriamientoBarra && ahora >= enfriamientoBarraHasta)
                {
                    enEnfriamientoBarra = false;
                    ActualizarEstadoBotonesBarra();
                }
                DetenerTimerEnfriamientoSiLibre();
            };

            timerEstadoMensaje = new DispatcherTimer();
            timerEstadoMensaje.Interval = TimeSpan.FromSeconds(3);
            timerEstadoMensaje.Tick += delegate
            {
                timerEstadoMensaje.Stop();
                if (txtEstadoMensaje.Text == "Enviado")
                {
                    MostrarEstadoMensaje("", false);
                }
            };
        }

        public bool TieneCampoEnfocado()
        {
            return txtMensaje.IsKeyboardFocused || txtOtraRespuesta.IsKeyboardFocused;
        }

        public bool EsZonaInteractiva(DependencyObject origen)
        {
            DependencyObject actual = origen;
            while (actual != null)
            {
                if (actual == panelPermiso || actual == panelPregunta || actual == panelMensaje ||
                    actual == btnEncoger || actual == btnAbrirTerminal || actual == btnOcultar)
                {
                    return true;
                }
                if (actual is TextBox || actual is ScrollBar || actual is ScrollViewer)
                {
                    return true;
                }
                actual = VisualTreeHelper.GetParent(actual);
            }
            return false;
        }

        public bool EstaEnBarra(DependencyObject origen)
        {
            DependencyObject actual = origen;
            while (actual != null)
            {
                if (actual == Barra) return true;
                actual = VisualTreeHelper.GetParent(actual);
            }
            return false;
        }

        public void AplicarCursorArrastre(bool moviendo)
        {
            Barra.Cursor = moviendo ? Cursors.SizeAll : Cursors.Arrow;
            cuerpoTarjeta.Cursor = moviendo ? Cursors.SizeAll : Cursors.Hand;
        }

        public void EstablecerCompacta(bool valor)
        {
            if (compacta == valor) return;
            compacta = valor;
            if (compacta && TieneCampoEnfocado() && AlSoltarFocoCampo != null)
            {
                AlSoltarFocoCampo();
            }
            cuerpoTarjeta.Visibility = compacta ? Visibility.Collapsed : Visibility.Visible;
            iconoEncoger.Data = compacta ? geomAbrir : geomEncoger;
            btnEncoger.ToolTip = compacta ? "Abrir" : "Encoger";
            Barra.CornerRadius = compacta ? new CornerRadius(2) : new CornerRadius(2, 2, 0, 0);
            btnOcultar.CornerRadius = compacta ? new CornerRadius(0, 2, 2, 0) : new CornerRadius(0, 2, 0, 0);
            if (AlCambiarCompacta != null)
            {
                AlCambiarCompacta(compacta);
            }
        }

        public void AlMostrarVentana()
        {
            ActivarProteccionMovimiento();
        }

        public void ActivarProteccionMovimiento()
        {
            // Anula cualquier clic que haya empezado antes del movimiento o cambio de sesión
            // y desactiva los botones el mismo tiempo que al aparecer.
            botonPresionado = null;
            idAlPresionar = null;
            sugeridaPresionada = false;
            claveSugeridaAlPresionar = null;
            botonBarraPresionado = null;

            IniciarEnfriamientoBarra();

            if (peticionActual != null)
            {
                IniciarEnfriamiento();
            }
            if (!string.IsNullOrEmpty(claveSugeridaActual))
            {
                IniciarEnfriamientoSugerida();
            }
        }

        public void NotificarResultadoRespuesta(string id, bool ok, string error)
        {
            if (!string.Equals(id, peticionIdActual, StringComparison.Ordinal))
            {
                enviandoRespuesta = false;
                ActualizarEstadoBotonesPeticion();
                return;
            }
            if (ok)
            {
                // Mantener apagado brevemente hasta que el siguiente sondeo retire la petición.
                MostrarErrorPeticion("");
            }
            else
            {
                enviandoRespuesta = false;
                MostrarErrorPeticion(string.IsNullOrEmpty(error) ? "No se pudo enviar la respuesta." : error);
                ActualizarEstadoBotonesPeticion();
            }
        }

        public void NotificarResultadoMensaje(bool ok, string error, bool esSugerida)
        {
            enviandoMensaje = false;
            ActualizarEstadoBotonesMensaje();
            if (ok)
            {
                if (!esSugerida)
                {
                    txtMensaje.Text = "";
                }
                MostrarEstadoMensaje("Enviado", false);
                timerEstadoMensaje.Stop();
                timerEstadoMensaje.Start();
            }
            else
            {
                MostrarEstadoMensaje(string.IsNullOrEmpty(error) ? "No se pudo enviar el mensaje." : error, true);
            }
        }

        public void AplicarDatos(DatosEstado datos)
        {
            if (datos == null) datos = new DatosEstado();

            Tarjeta.BorderBrush = datos.Atencion ? pincelAtencion : pincelBorde;

            string nombre = datos.Nombre ?? "";
            bool hayNombre = !string.IsNullOrEmpty(nombre);
            bool hayTitulo = !string.IsNullOrEmpty(datos.Titulo);
            bool hayDetalle = !string.IsNullOrEmpty(datos.Detalle);
            textoMetaOriginal = datos.Meta ?? "";

            txtNombre.Text = nombre;
            txtNombre.ToolTip = hayNombre ? nombre : null;
            txtNombre.Visibility = hayNombre ? Visibility.Visible : Visibility.Collapsed;

            txtTitulo.Text = datos.Titulo ?? "";
            txtTitulo.Visibility = hayTitulo ? Visibility.Visible : Visibility.Collapsed;

            txtDetalle.Text = datos.Detalle ?? "";
            txtDetalle.Visibility = hayDetalle ? Visibility.Visible : Visibility.Collapsed;
            txtDetalle.Margin = new Thickness(0, (hayTitulo || hayNombre) ? 4 : 0, 0, 0);

            AplicarPeticion(datos.Peticion);
            AplicarMensaje(datos.Peticion == null ? datos.Mensaje : null);
            ActualizarMeta(hayNombre || hayTitulo || hayDetalle || peticionActual != null);
            ActualizarMargenSuperiorSinEscena();

            string nuevaAnim = string.IsNullOrEmpty(datos.Animacion) ? "reposo" : datos.Animacion;
            if (!string.Equals(animacionActual, nuevaAnim, StringComparison.OrdinalIgnoreCase))
            {
                animacionActual = nuevaAnim;
                cuadrosActuales = cuadros.Obtener(nuevaAnim);
                totalCuadros = cuadrosActuales != null ? (cuadrosActuales.Length / RepositorioCuadros.BytesPorCuadro) : 0;
                indiceCuadro = 0;
                PintarCuadro(0);
            }
        }

        private void ActualizarMeta(bool hayContenidoArriba)
        {
            string textoMeta = textoMetaOriginal;
            if (peticionActual != null &&
                string.Equals(peticionActual.Tipo, "pregunta", StringComparison.OrdinalIgnoreCase) &&
                peticionActual.Preguntas.Count > 1)
            {
                textoMeta = string.Format(
                    CultureInfo.InvariantCulture,
                    "{0} de {1}",
                    indicePregunta + 1,
                    peticionActual.Preguntas.Count);
            }

            bool hayMeta = !string.IsNullOrEmpty(textoMeta);
            txtMeta.Text = textoMeta;
            txtMeta.Visibility = hayMeta ? Visibility.Visible : Visibility.Collapsed;
            txtMeta.Margin = new Thickness(0, hayContenidoArriba ? 8 : 0, 0, 0);
        }

        private void AplicarPeticion(DatosPeticion nueva)
        {
            string nuevoId = nueva != null ? nueva.Id : null;
            bool cambioId = !string.Equals(peticionIdActual, nuevoId, StringComparison.Ordinal);

            peticionActual = nueva;

            if (nueva == null)
            {
                if (cambioId)
                {
                    peticionIdActual = null;
                    enviandoRespuesta = false;
                    enEnfriamiento = false;
                    esperandoMedidaCuerpo = false;
                    DetenerTimerEnfriamientoSiLibre();
                    botonPresionado = null;
                    idAlPresionar = null;
                    indicePregunta = 0;
                    respuestasAcumuladas.Clear();
                    seleccionadasVarias.Clear();
                    txtOtraRespuesta.Text = "";
                    MostrarErrorPeticion("");
                }
                panelPermiso.Visibility = Visibility.Collapsed;
                panelPregunta.Visibility = Visibility.Collapsed;
                return;
            }

            bool esPermiso = string.Equals(nueva.Tipo, "permiso", StringComparison.OrdinalIgnoreCase);
            bool esPregunta = string.Equals(nueva.Tipo, "pregunta", StringComparison.OrdinalIgnoreCase) && nueva.Preguntas.Count > 0;

            if (cambioId)
            {
                peticionIdActual = nuevoId;
                enviandoRespuesta = false;
                botonPresionado = null;
                idAlPresionar = null;
                indicePregunta = 0;
                respuestasAcumuladas.Clear();
                seleccionadasVarias.Clear();
                txtOtraRespuesta.Text = "";
                MostrarErrorPeticion("");
                IniciarEnfriamiento();
            }

            if (esPermiso)
            {
                panelPermiso.Visibility = Visibility.Visible;
                panelPregunta.Visibility = Visibility.Collapsed;

                bool hayCuerpo = !string.IsNullOrEmpty(nueva.Cuerpo);
                cajaCuerpo.Visibility = hayCuerpo ? Visibility.Visible : Visibility.Collapsed;

                if (cambioId)
                {
                    txtCuerpo.Text = nueva.Cuerpo ?? "";
                    cuerpoLeido = !hayCuerpo;
                    esperandoMedidaCuerpo = hayCuerpo;
                    scrollCuerpo.ScrollToTop();
                    if (hayCuerpo)
                    {
                        string idEsperado = nuevoId;
                        scrollCuerpo.Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(delegate
                        {
                            if (!string.Equals(idEsperado, peticionIdActual, StringComparison.Ordinal)) return;
                            esperandoMedidaCuerpo = false;
                            scrollCuerpo.UpdateLayout();
                            EvaluarLecturaCuerpo();
                        }));
                    }
                }

                ActualizarEstadoBotonesPeticion();
            }
            else if (esPregunta)
            {
                panelPermiso.Visibility = Visibility.Collapsed;
                panelPregunta.Visibility = Visibility.Visible;

                if (cambioId)
                {
                    DibujarPreguntaActual();
                }
                else
                {
                    ActualizarEstadoBotonesPeticion();
                }
            }
            else
            {
                panelPermiso.Visibility = Visibility.Collapsed;
                panelPregunta.Visibility = Visibility.Collapsed;
            }
        }

        private void DibujarPreguntaActual()
        {
            if (peticionActual == null || peticionActual.Preguntas.Count == 0) return;
            if (indicePregunta < 0 || indicePregunta >= peticionActual.Preguntas.Count)
            {
                indicePregunta = 0;
            }

            PreguntaPeticion preg = peticionActual.Preguntas[indicePregunta];
            txtPregunta.Text = preg.Pregunta ?? "";

            listaOpciones.Children.Clear();
            botonesOpciones.Clear();
            seleccionadasVarias.Clear();

            for (int i = 0; i < preg.Opciones.Count; i++)
            {
                int idx = i;
                OpcionPregunta opc = preg.Opciones[i];

                Border btn = new Border();
                btn.Background = pincelAlto;
                btn.BorderBrush = pincelBorde;
                btn.BorderThickness = new Thickness(2);
                btn.CornerRadius = new CornerRadius(2);
                btn.MinHeight = 36;
                btn.Padding = new Thickness(10, 6, 10, 6);
                btn.Margin = new Thickness(0, i == 0 ? 0 : 6, 0, 0);
                btn.Cursor = Cursors.Hand;
                btn.Focusable = false;
                btn.Tag = idx;

                StackPanel sp = new StackPanel();
                sp.VerticalAlignment = VerticalAlignment.Center;

                TextBlock lbl = new TextBlock();
                lbl.FontFamily = fuenteUi;
                lbl.FontSize = 14;
                lbl.FontWeight = FontWeights.SemiBold;
                lbl.Foreground = pincelTexto;
                lbl.TextWrapping = TextWrapping.Wrap;
                lbl.Text = opc.Etiqueta ?? "";
                sp.Children.Add(lbl);

                if (!string.IsNullOrEmpty(opc.Descripcion))
                {
                    TextBlock desc = new TextBlock();
                    desc.FontFamily = fuenteUi;
                    desc.FontSize = 12;
                    desc.LineHeight = 18;
                    desc.LineStackingStrategy = LineStackingStrategy.BlockLineHeight;
                    desc.Foreground = pincelSec;
                    desc.TextWrapping = TextWrapping.Wrap;
                    desc.Margin = new Thickness(0, 2, 0, 0);
                    desc.Text = opc.Descripcion;
                    sp.Children.Add(desc);
                }

                btn.Child = sp;

                btn.MouseEnter += delegate
                {
                    if (EstaBotonPeticionActivo(btn))
                    {
                        btn.BorderBrush = pincelAtencion;
                    }
                };
                btn.MouseLeave += delegate
                {
                    ActualizarBordeOpcion(btn, idx, preg.Varias);
                };

                ConectarBotonPeticion(btn, delegate(string id)
                {
                    if (preg.Varias)
                    {
                        if (seleccionadasVarias.Contains(idx)) seleccionadasVarias.Remove(idx);
                        else seleccionadasVarias.Add(idx);
                        ActualizarBordeOpcion(btn, idx, true);
                        ActualizarEstadoBotonesPeticion();
                    }
                    else
                    {
                        RegistrarRespuestaPregunta(id, preg.Pregunta, opc.Etiqueta ?? "");
                    }
                }, false);

                listaOpciones.Children.Add(btn);
                botonesOpciones.Add(btn);
            }

            btnListo.Visibility = preg.Varias ? Visibility.Visible : Visibility.Collapsed;
            ActualizarMeta(true);
            ActualizarEstadoBotonesPeticion();
        }

        private void ActualizarBordeOpcion(Border btn, int idx, bool varias)
        {
            if (varias && seleccionadasVarias.Contains(idx))
            {
                btn.BorderBrush = pincelAtencion;
            }
            else
            {
                btn.BorderBrush = pincelBorde;
            }
        }

        private void ConfirmarSeleccionVarias(string id)
        {
            if (peticionActual == null || indicePregunta >= peticionActual.Preguntas.Count) return;
            PreguntaPeticion preg = peticionActual.Preguntas[indicePregunta];
            if (!preg.Varias || seleccionadasVarias.Count == 0) return;

            List<string> etiquetas = new List<string>();
            for (int i = 0; i < preg.Opciones.Count; i++)
            {
                if (seleccionadasVarias.Contains(i))
                {
                    etiquetas.Add(preg.Opciones[i].Etiqueta ?? "");
                }
            }
            if (etiquetas.Count == 0) return;

            RegistrarRespuestaPregunta(id, preg.Pregunta, string.Join(", ", etiquetas.ToArray()));
        }

        private void EnviarOtraRespuesta()
        {
            if (peticionActual == null || enviandoRespuesta || enEnfriamiento) return;
            if (!string.Equals(peticionActual.Tipo, "pregunta", StringComparison.OrdinalIgnoreCase)) return;
            if (indicePregunta < 0 || indicePregunta >= peticionActual.Preguntas.Count) return;

            string texto = (txtOtraRespuesta.Text ?? "").Trim();
            if (texto.Length == 0) return;

            PreguntaPeticion preg = peticionActual.Preguntas[indicePregunta];
            string respuestaFinal = texto;
            if (preg.Varias && seleccionadasVarias.Count > 0)
            {
                List<string> partes = new List<string>();
                for (int i = 0; i < preg.Opciones.Count; i++)
                {
                    if (seleccionadasVarias.Contains(i))
                    {
                        partes.Add(preg.Opciones[i].Etiqueta ?? "");
                    }
                }
                partes.Add(texto);
                respuestaFinal = string.Join(", ", partes.ToArray());
            }

            txtOtraRespuesta.Text = "";
            if (AlSoltarFocoCampo != null) AlSoltarFocoCampo();
            RegistrarRespuestaPregunta(peticionIdActual, preg.Pregunta, respuestaFinal);
        }

        private void RegistrarRespuestaPregunta(string id, string clavePregunta, string valor)
        {
            if (peticionActual == null || !string.Equals(id, peticionIdActual, StringComparison.Ordinal)) return;

            respuestasAcumuladas[clavePregunta] = valor;

            if (indicePregunta + 1 < peticionActual.Preguntas.Count)
            {
                indicePregunta++;
                txtOtraRespuesta.Text = "";
                DibujarPreguntaActual();
                IniciarEnfriamiento();
            }
            else
            {
                enviandoRespuesta = true;
                MostrarErrorPeticion("");
                ActualizarEstadoBotonesPeticion();
                Dictionary<string, string> copia = new Dictionary<string, string>(respuestasAcumuladas);
                if (AlResponderPreguntas != null)
                {
                    AlResponderPreguntas(id, copia);
                }
            }
        }

        private void EnviarRespuestaPermiso(string id, string decision)
        {
            if (peticionActual == null || !string.Equals(id, peticionIdActual, StringComparison.Ordinal)) return;
            enviandoRespuesta = true;
            MostrarErrorPeticion("");
            ActualizarEstadoBotonesPeticion();
            if (AlResponderPermiso != null)
            {
                AlResponderPermiso(id, decision);
            }
        }

        private void DetenerTimerEnfriamientoSiLibre()
        {
            if (!enEnfriamiento && !enEnfriamientoSugerida && !enEnfriamientoBarra)
            {
                timerEnfriamiento.Stop();
            }
        }

        private void IniciarEnfriamientoBarra()
        {
            if (modoCaptura)
            {
                enEnfriamientoBarra = false;
                DetenerTimerEnfriamientoSiLibre();
                ActualizarEstadoBotonesBarra();
                return;
            }
            enEnfriamientoBarra = true;
            enfriamientoBarraHasta = DateTime.UtcNow.AddMilliseconds(800);
            timerEnfriamiento.Start();
            ActualizarEstadoBotonesBarra();
        }

        private Border CrearBotonBarra(Geometry geometria, string ayuda, out System.Windows.Shapes.Path icono)
        {
            Border btn = new Border();
            btn.Width = 40;
            btn.Height = AltoBarra;
            btn.BorderThickness = new Thickness(0);
            btn.Background = Brushes.Transparent;
            btn.Cursor = Cursors.Hand;
            btn.Focusable = false;
            btn.ToolTip = ayuda;
            btn.SnapsToDevicePixels = true;

            icono = new System.Windows.Shapes.Path();
            icono.Width = 10;
            icono.Height = 10;
            icono.Data = geometria;
            icono.Stroke = pincelTextoOscuro;
            icono.StrokeThickness = 1.2;
            icono.StrokeStartLineCap = PenLineCap.Round;
            icono.StrokeEndLineCap = PenLineCap.Round;
            icono.StrokeLineJoin = PenLineJoin.Miter;
            icono.Fill = Brushes.Transparent;
            icono.HorizontalAlignment = HorizontalAlignment.Center;
            icono.VerticalAlignment = VerticalAlignment.Center;
            icono.IsHitTestVisible = false;
            btn.Child = icono;

            return btn;
        }

        private void ActualizarVisualBotonBarra(Border btn)
        {
            bool esOcultar = btn == btnOcultar;
            System.Windows.Shapes.Path icono = esOcultar
                ? iconoOcultar
                : (btn == btnAbrirTerminal ? iconoAbrirTerminal : iconoEncoger);
            bool activo = !enEnfriamientoBarra;
            bool resaltado = activo && (botonBarraPresionado == btn || btn.IsMouseOver);

            btn.Opacity = activo ? 1.0 : 0.45;
            btn.Cursor = activo ? Cursors.Hand : Cursors.Arrow;

            if (esOcultar)
            {
                btn.Background = resaltado ? pincelFondoCampo : Brushes.Transparent;
                icono.Stroke = resaltado ? pincelCerrarHover : pincelTextoOscuro;
            }
            else
            {
                btn.Background = resaltado ? pincelBarraHover : Brushes.Transparent;
                icono.Stroke = pincelTextoOscuro;
            }
        }

        private void ActualizarEstadoBotonesBarra()
        {
            ActualizarVisualBotonBarra(btnEncoger);
            ActualizarVisualBotonBarra(btnAbrirTerminal);
            ActualizarVisualBotonBarra(btnOcultar);
        }

        private void ConectarBotonBarra(Border btn, Action accion)
        {
            btn.MouseEnter += delegate
            {
                ActualizarVisualBotonBarra(btn);
            };
            btn.MouseLeave += delegate
            {
                ActualizarVisualBotonBarra(btn);
            };
            btn.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                if (enEnfriamientoBarra) return;
                botonBarraPresionado = btn;
                ActualizarVisualBotonBarra(btn);
                try { btn.CaptureMouse(); } catch { }
            };
            btn.MouseLeftButtonUp += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                Border pres = botonBarraPresionado;
                botonBarraPresionado = null;
                try { if (btn.IsMouseCaptured) btn.ReleaseMouseCapture(); } catch { }
                ActualizarVisualBotonBarra(btn);

                if (pres != btn || enEnfriamientoBarra) return;
                Point pos = e.GetPosition(btn);
                if (pos.X < 0 || pos.Y < 0 || pos.X > btn.ActualWidth || pos.Y > btn.ActualHeight) return;

                accion();
            };
            btn.LostMouseCapture += delegate
            {
                if (botonBarraPresionado == btn)
                {
                    botonBarraPresionado = null;
                    ActualizarVisualBotonBarra(btn);
                }
            };
        }

        private void IniciarEnfriamiento()
        {
            if (modoCaptura)
            {
                enEnfriamiento = false;
                DetenerTimerEnfriamientoSiLibre();
                ActualizarEstadoBotonesPeticion();
                return;
            }
            enEnfriamiento = true;
            enfriamientoHasta = DateTime.UtcNow.AddMilliseconds(800);
            timerEnfriamiento.Start();
            ActualizarEstadoBotonesPeticion();
        }

        private void IniciarEnfriamientoSugerida()
        {
            if (modoCaptura)
            {
                enEnfriamientoSugerida = false;
                DetenerTimerEnfriamientoSiLibre();
                ActualizarEstadoBotonesMensaje();
                return;
            }
            enEnfriamientoSugerida = true;
            enfriamientoSugeridaHasta = DateTime.UtcNow.AddMilliseconds(800);
            timerEnfriamiento.Start();
            ActualizarEstadoBotonesMensaje();
        }

        private static string ClaveSugerida(SugeridaMensaje sug)
        {
            if (sug == null || string.IsNullOrEmpty(sug.Sesion) || string.IsNullOrEmpty(sug.Boton) || string.IsNullOrEmpty(sug.Texto))
            {
                return null;
            }
            return sug.Sesion + "\0" + sug.Texto;
        }

        private void AlCambiarScrollCuerpo(object sender, ScrollChangedEventArgs e)
        {
            if (esperandoMedidaCuerpo) return;
            EvaluarLecturaCuerpo();
        }

        private void EvaluarLecturaCuerpo()
        {
            if (peticionActual == null || !string.Equals(peticionActual.Tipo, "permiso", StringComparison.OrdinalIgnoreCase))
            {
                return;
            }
            if (string.IsNullOrEmpty(peticionActual.Cuerpo))
            {
                cuerpoLeido = true;
            }
            else if (scrollCuerpo.ScrollableHeight <= 1.0)
            {
                cuerpoLeido = true;
            }
            else if (scrollCuerpo.VerticalOffset >= scrollCuerpo.ScrollableHeight - 2.0)
            {
                cuerpoLeido = true;
            }
            ActualizarEstadoBotonesPeticion();
        }

        private bool EstaBotonPeticionActivo(Border btn)
        {
            if (peticionActual == null) return false;
            if (enEnfriamiento || enviandoRespuesta) return false;
            if (btn == btnSi)
            {
                if (!peticionActual.PuedeAprobar) return true;
                return cuerpoLeido;
            }
            if (btn == btnListo)
            {
                return seleccionadasVarias.Count > 0;
            }
            return true;
        }

        private void ActualizarEstadoBotonesPeticion()
        {
            bool bloqueadoGlobal = enEnfriamiento || enviandoRespuesta;

            if (peticionActual != null && string.Equals(peticionActual.Tipo, "permiso", StringComparison.OrdinalIgnoreCase))
            {
                if (!peticionActual.PuedeAprobar)
                {
                    txtBtnSi.Text = "Abrir la terminal";
                }
                else if (!cuerpoLeido && scrollCuerpo.ScrollableHeight > 1.0)
                {
                    txtBtnSi.Text = "Baja para leerlo todo";
                }
                else
                {
                    txtBtnSi.Text = "Sí, esta vez";
                }

                bool siActivo = !bloqueadoGlobal && (!peticionActual.PuedeAprobar || cuerpoLeido);
                AplicarEstadoVisualBoton(btnSi, siActivo);
                AplicarEstadoVisualBoton(btnNo, !bloqueadoGlobal);
            }

            if (peticionActual != null && string.Equals(peticionActual.Tipo, "pregunta", StringComparison.OrdinalIgnoreCase))
            {
                for (int i = 0; i < botonesOpciones.Count; i++)
                {
                    AplicarEstadoVisualBoton(botonesOpciones[i], !bloqueadoGlobal);
                }
                bool listoActivo = !bloqueadoGlobal && seleccionadasVarias.Count > 0;
                AplicarEstadoVisualBoton(btnListo, listoActivo);
            }
        }

        private void AplicarEstadoVisualBoton(Border btn, bool activo)
        {
            btn.Opacity = activo ? 1.0 : 0.45;
            btn.Cursor = activo ? Cursors.Hand : Cursors.Arrow;
        }

        private void MostrarErrorPeticion(string texto)
        {
            bool hay = !string.IsNullOrEmpty(texto);
            txtErrorPeticion.Text = texto ?? "";
            txtErrorPeticion.Foreground = pincelAtencion;
            txtErrorPeticion.Visibility = hay ? Visibility.Visible : Visibility.Collapsed;

            txtErrorPregunta.Text = texto ?? "";
            txtErrorPregunta.Foreground = pincelAtencion;
            txtErrorPregunta.Visibility = hay ? Visibility.Visible : Visibility.Collapsed;
        }

        private void AplicarMensaje(DatosMensaje nuevo)
        {
            mensajeActual = nuevo;
            destinosActuales.Clear();

            string nuevaClaveSugerida = ClaveSugerida(nuevo != null ? nuevo.Sugerida : null);
            bool cambioSugerida = !string.Equals(claveSugeridaActual, nuevaClaveSugerida, StringComparison.Ordinal);

            if (nuevo == null)
            {
                if (cambioSugerida)
                {
                    claveSugeridaActual = null;
                    enEnfriamientoSugerida = false;
                    sugeridaPresionada = false;
                    claveSugeridaAlPresionar = null;
                    DetenerTimerEnfriamientoSiLibre();
                }
                panelMensaje.Visibility = Visibility.Collapsed;
                return;
            }

            for (int i = 0; i < nuevo.Destinos.Count; i++)
            {
                destinosActuales.Add(nuevo.Destinos[i]);
            }

            panelMensaje.Visibility = Visibility.Visible;

            if (cambioSugerida)
            {
                claveSugeridaActual = nuevaClaveSugerida;
                sugeridaPresionada = false;
                claveSugeridaAlPresionar = null;
                if (nuevaClaveSugerida != null)
                {
                    IniciarEnfriamientoSugerida();
                }
                else
                {
                    enEnfriamientoSugerida = false;
                    DetenerTimerEnfriamientoSiLibre();
                }
            }

            if (nuevaClaveSugerida != null)
            {
                txtBtnSugerida.Text = nuevo.Sugerida.Boton;
                btnSugerida.Visibility = Visibility.Visible;
            }
            else
            {
                btnSugerida.Visibility = Visibility.Collapsed;
            }

            bool hayTextoEscrito = !string.IsNullOrEmpty(txtMensaje.Text);
            DestinoMensaje encontrado = BuscarDestino(destinoElegidoId);
            if (encontrado != null)
            {
                destinoElegidoNombre = encontrado.Nombre;
            }
            else if (!hayTextoEscrito)
            {
                if (destinosActuales.Count > 0)
                {
                    destinoElegidoId = destinosActuales[0].Id;
                    destinoElegidoNombre = destinosActuales[0].Nombre;
                }
                else
                {
                    destinoElegidoId = null;
                    destinoElegidoNombre = null;
                }
            }
            // Si hay texto escrito y el destino desapareció, se conserva destinoElegidoId y su nombre.

            ActualizarTextoDestino();
            ActualizarEstadoBotonesMensaje();
        }

        private DestinoMensaje BuscarDestino(string id)
        {
            if (string.IsNullOrEmpty(id)) return null;
            for (int i = 0; i < destinosActuales.Count; i++)
            {
                if (string.Equals(destinosActuales[i].Id, id, StringComparison.Ordinal))
                {
                    return destinosActuales[i];
                }
            }
            return null;
        }

        private void CambiarDestinoSiguiente()
        {
            if (destinosActuales.Count <= 1) return;
            int idx = -1;
            for (int i = 0; i < destinosActuales.Count; i++)
            {
                if (string.Equals(destinosActuales[i].Id, destinoElegidoId, StringComparison.Ordinal))
                {
                    idx = i;
                    break;
                }
            }
            int siguiente = (idx + 1) % destinosActuales.Count;
            destinoElegidoId = destinosActuales[siguiente].Id;
            destinoElegidoNombre = destinosActuales[siguiente].Nombre;
            ActualizarTextoDestino();
        }

        private void ActualizarTextoDestino()
        {
            if (string.IsNullOrEmpty(destinoElegidoNombre))
            {
                btnDestino.Visibility = Visibility.Collapsed;
                return;
            }
            btnDestino.Visibility = Visibility.Visible;
            txtDestino.Text = "Para: " + destinoElegidoNombre;
            btnDestino.Cursor = destinosActuales.Count > 1 ? Cursors.Hand : Cursors.Arrow;
            btnDestino.ToolTip = destinosActuales.Count > 1 ? "Clic para cambiar de sesión" : null;
        }

        private void ActualizarEstadoBotonesMensaje()
        {
            AplicarEstadoVisualBoton(btnSugerida, !enviandoMensaje && !enEnfriamientoSugerida);
            txtMensaje.IsEnabled = !enviandoMensaje;
        }

        private void ConectarBotonSugerida(Border btn)
        {
            btn.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                if (enviandoMensaje || enEnfriamientoSugerida || string.IsNullOrEmpty(claveSugeridaActual)) return;
                sugeridaPresionada = true;
                claveSugeridaAlPresionar = claveSugeridaActual;
                try { btn.CaptureMouse(); } catch { }
            };

            btn.MouseLeftButtonUp += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                bool estaba = sugeridaPresionada;
                string clavePres = claveSugeridaAlPresionar;
                sugeridaPresionada = false;
                claveSugeridaAlPresionar = null;
                try { if (btn.IsMouseCaptured) btn.ReleaseMouseCapture(); } catch { }

                if (!estaba || enviandoMensaje || enEnfriamientoSugerida) return;
                if (string.IsNullOrEmpty(clavePres) || !string.Equals(clavePres, claveSugeridaActual, StringComparison.Ordinal)) return;

                Point pos = e.GetPosition(btn);
                if (pos.X < 0 || pos.Y < 0 || pos.X > btn.ActualWidth || pos.Y > btn.ActualHeight) return;

                EnviarSugerida();
            };

            btn.LostMouseCapture += delegate
            {
                sugeridaPresionada = false;
                claveSugeridaAlPresionar = null;
            };
        }

        private void MostrarEstadoMensaje(string texto, bool esError)
        {
            bool hay = !string.IsNullOrEmpty(texto);
            txtEstadoMensaje.Text = texto ?? "";
            txtEstadoMensaje.Foreground = esError ? pincelAtencion : pincelSec;
            txtEstadoMensaje.Visibility = hay ? Visibility.Visible : Visibility.Collapsed;
        }

        private void EnviarSugerida()
        {
            if (enviandoMensaje || mensajeActual == null || mensajeActual.Sugerida == null) return;
            SugeridaMensaje sug = mensajeActual.Sugerida;
            if (string.IsNullOrEmpty(sug.Sesion) || string.IsNullOrEmpty(sug.Texto)) return;

            enviandoMensaje = true;
            MostrarEstadoMensaje("", false);
            ActualizarEstadoBotonesMensaje();
            if (AlSoltarFocoCampo != null) AlSoltarFocoCampo();
            if (AlEnviarMensaje != null)
            {
                AlEnviarMensaje(sug.Sesion, sug.Texto, true);
            }
        }

        private void EnviarMensajeEscrito()
        {
            if (enviandoMensaje) return;
            string texto = (txtMensaje.Text ?? "").Trim();
            if (texto.Length == 0) return;

            DestinoMensaje activo = BuscarDestino(destinoElegidoId);
            if (activo == null)
            {
                MostrarEstadoMensaje("Esa sesión está ocupada.", true);
                if (AlSoltarFocoCampo != null) AlSoltarFocoCampo();
                return;
            }

            enviandoMensaje = true;
            MostrarEstadoMensaje("", false);
            ActualizarEstadoBotonesMensaje();
            if (AlSoltarFocoCampo != null) AlSoltarFocoCampo();
            if (AlEnviarMensaje != null)
            {
                AlEnviarMensaje(activo.Id, texto, false);
            }
        }

        private Border CrearBotonBase(Brush fondo, Brush borde, Brush textoColor, string texto, out TextBlock txt)
        {
            Border b = new Border();
            b.Background = fondo;
            b.BorderBrush = borde;
            b.BorderThickness = new Thickness(2);
            b.CornerRadius = new CornerRadius(2);
            b.Padding = new Thickness(10, 0, 10, 0);
            b.Cursor = Cursors.Hand;
            b.Focusable = false;

            txt = new TextBlock();
            txt.FontFamily = fuenteUi;
            txt.FontSize = 14;
            txt.FontWeight = FontWeights.SemiBold;
            txt.Foreground = textoColor;
            txt.Text = texto;
            txt.HorizontalAlignment = HorizontalAlignment.Center;
            txt.VerticalAlignment = VerticalAlignment.Center;
            txt.TextWrapping = TextWrapping.Wrap;
            txt.TextAlignment = TextAlignment.Center;
            b.Child = txt;

            if (borde == pincelBorde)
            {
                b.MouseEnter += delegate
                {
                    if (b.Opacity >= 0.99) b.BorderBrush = pincelAtencion;
                };
                b.MouseLeave += delegate
                {
                    b.BorderBrush = pincelBorde;
                };
            }

            return b;
        }

        private void ConectarBotonPeticion(Border btn, Action<string> accion, bool esPrincipalPermiso)
        {
            btn.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                if (!EstaBotonPeticionActivo(btn)) return;
                if (string.IsNullOrEmpty(peticionIdActual)) return;
                botonPresionado = btn;
                idAlPresionar = peticionIdActual;
                try { btn.CaptureMouse(); } catch { }
            };

            btn.MouseLeftButtonUp += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                Border pres = botonPresionado;
                string idPres = idAlPresionar;
                botonPresionado = null;
                idAlPresionar = null;
                try { if (btn.IsMouseCaptured) btn.ReleaseMouseCapture(); } catch { }

                if (pres != btn) return;
                if (string.IsNullOrEmpty(idPres) || !string.Equals(idPres, peticionIdActual, StringComparison.Ordinal)) return;
                if (!EstaBotonPeticionActivo(btn)) return;

                Point pos = e.GetPosition(btn);
                if (pos.X < 0 || pos.Y < 0 || pos.X > btn.ActualWidth || pos.Y > btn.ActualHeight) return;

                accion(idPres);
            };

            btn.LostMouseCapture += delegate
            {
                if (botonPresionado == btn)
                {
                    botonPresionado = null;
                    idAlPresionar = null;
                }
            };
        }

        private void ConectarBotonSimple(Border btn, Action accion)
        {
            bool pres = false;
            btn.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                if (btn.Opacity < 0.99) return;
                pres = true;
                try { btn.CaptureMouse(); } catch { }
            };
            btn.MouseLeftButtonUp += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                bool estaba = pres;
                pres = false;
                try { if (btn.IsMouseCaptured) btn.ReleaseMouseCapture(); } catch { }
                if (!estaba || btn.Opacity < 0.99) return;
                Point pos = e.GetPosition(btn);
                if (pos.X < 0 || pos.Y < 0 || pos.X > btn.ActualWidth || pos.Y > btn.ActualHeight) return;
                accion();
            };
            btn.LostMouseCapture += delegate { pres = false; };
        }

        private Border CrearCampoTexto(string ayuda, out TextBox tb, out TextBlock ph)
        {
            Border borde = new Border();
            borde.Height = 36;
            borde.Background = pincelFondoCampo;
            borde.BorderBrush = pincelBorde;
            borde.BorderThickness = new Thickness(2);
            borde.CornerRadius = new CornerRadius(2);

            Grid g = new Grid();

            ph = new TextBlock();
            ph.Text = ayuda;
            ph.FontFamily = fuenteUi;
            ph.FontSize = 14;
            ph.Foreground = pincelSec;
            ph.VerticalAlignment = VerticalAlignment.Center;
            ph.Margin = new Thickness(8, 0, 8, 0);
            ph.IsHitTestVisible = false;
            ph.TextTrimming = TextTrimming.CharacterEllipsis;

            tb = new TextBox();
            tb.MaxLength = 2000;
            tb.AcceptsReturn = false;
            tb.Background = Brushes.Transparent;
            tb.BorderThickness = new Thickness(0);
            tb.Foreground = pincelTexto;
            tb.CaretBrush = pincelTexto;
            tb.FontFamily = fuenteUi;
            tb.FontSize = 14;
            tb.VerticalContentAlignment = VerticalAlignment.Center;
            tb.Padding = new Thickness(6, 0, 6, 0);

            g.Children.Add(ph);
            g.Children.Add(tb);
            borde.Child = g;
            return borde;
        }

        private void ConectarCampoTexto(Border borde, TextBox tb, TextBlock ph, Action alEnter, Action alEscape)
        {
            tb.TextChanged += delegate
            {
                ph.Visibility = string.IsNullOrEmpty(tb.Text) ? Visibility.Visible : Visibility.Collapsed;
            };
            tb.GotKeyboardFocus += delegate
            {
                borde.BorderBrush = pincelAtencion;
            };
            tb.LostKeyboardFocus += delegate
            {
                borde.BorderBrush = pincelBorde;
                if (!TieneCampoEnfocado() && AlSoltarFocoCampo != null)
                {
                    AlSoltarFocoCampo();
                }
            };
            borde.PreviewMouseLeftButtonDown += delegate
            {
                if (AlPedirFocoCampo != null) AlPedirFocoCampo(tb);
            };
            tb.PreviewKeyDown += delegate(object s, KeyEventArgs e)
            {
                if (e.Key == Key.Enter)
                {
                    e.Handled = true;
                    alEnter();
                }
                else if (e.Key == Key.Escape)
                {
                    e.Handled = true;
                    alEscape();
                }
            };
        }

        private TextBlock CrearTextoAviso()
        {
            TextBlock tb = new TextBlock();
            tb.FontFamily = fuenteUi;
            tb.FontSize = 12;
            tb.Foreground = pincelAtencion;
            tb.TextWrapping = TextWrapping.Wrap;
            tb.Margin = new Thickness(0, 6, 0, 0);
            tb.Visibility = Visibility.Collapsed;
            return tb;
        }

        private static void AplicarEstiloScrollDiscreto(ScrollViewer sv)
        {
            try
            {
                const string xaml =
                    "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' " +
                    "xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='ScrollBar'>" +
                    "<Setter Property='Width' Value='6'/>" +
                    "<Setter Property='MinWidth' Value='6'/>" +
                    "<Setter Property='Background' Value='Transparent'/>" +
                    "<Setter Property='Template'>" +
                    "<Setter.Value>" +
                    "<ControlTemplate TargetType='ScrollBar'>" +
                    "<Grid Background='Transparent' Width='6'>" +
                    "<Track x:Name='PART_Track' IsDirectionReversed='True'>" +
                    "<Track.Thumb>" +
                    "<Thumb>" +
                    "<Thumb.Template>" +
                    "<ControlTemplate TargetType='Thumb'>" +
                    "<Border Background='#4A453D' CornerRadius='3' Margin='1,2,1,2'/>" +
                    "</ControlTemplate>" +
                    "</Thumb.Template>" +
                    "</Thumb>" +
                    "</Track.Thumb>" +
                    "</Track>" +
                    "</Grid>" +
                    "</ControlTemplate>" +
                    "</Setter.Value>" +
                    "</Setter>" +
                    "</Style>";
                Style estilo = (Style)XamlReader.Parse(xaml);
                sv.Resources.Add(typeof(ScrollBar), estilo);
            }
            catch
            {
                // Si no se puede aplicar el estilo, se usa la barra estándar.
            }
        }

        public void AvanzarCuadro()
        {
            if (totalCuadros <= 0) return;
            if (!SystemParameters.ClientAreaAnimation)
            {
                if (indiceCuadro != 0)
                {
                    indiceCuadro = 0;
                    PintarCuadro(0);
                }
                return;
            }
            indiceCuadro = (indiceCuadro + 1) % totalCuadros;
            PintarCuadro(indiceCuadro);
        }

        public void PintarCuadroEstatico()
        {
            if (totalCuadros <= 0)
            {
                MostrarEscena(false);
                return;
            }
            PintarCuadro(20 % totalCuadros);
        }

        private void ActualizarMargenSuperiorSinEscena()
        {
            txtNombre.Margin = new Thickness(0, 0, 0, 2);
            txtTitulo.Margin = new Thickness(0);
        }

        private void MostrarEscena(bool visible)
        {
            escenaVisible = visible;
            ImagenLink.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;
            lineaSeparadora.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;
            ActualizarMargenSuperiorSinEscena();
        }

        private void PintarCuadro(int f)
        {
            if (cuadrosActuales == null || totalCuadros <= 0)
            {
                MostrarEscena(false);
                return;
            }
            MostrarEscena(true);
            int idx = ((f % totalCuadros) + totalCuadros) % totalCuadros;
            int offset = idx * RepositorioCuadros.BytesPorCuadro;
            for (int i = 0; i < RepositorioCuadros.BytesPorCuadro; i++)
            {
                byte b = cuadrosActuales[offset + i];
                byte c0 = (byte)(b >> 4);
                byte c1 = (byte)(b & 0x0F);
                if (c0 > 4) c0 = 0;
                if (c1 > 4) c1 = 0;

                int p = i * 8;
                pixelesBgra[p] = PaletaBgra[c0, 0];
                pixelesBgra[p + 1] = PaletaBgra[c0, 1];
                pixelesBgra[p + 2] = PaletaBgra[c0, 2];
                pixelesBgra[p + 3] = PaletaBgra[c0, 3];

                pixelesBgra[p + 4] = PaletaBgra[c1, 0];
                pixelesBgra[p + 5] = PaletaBgra[c1, 1];
                pixelesBgra[p + 6] = PaletaBgra[c1, 2];
                pixelesBgra[p + 7] = PaletaBgra[c1, 3];
            }
            bitmap.WritePixels(new Int32Rect(0, 0, RepositorioCuadros.Ancho, RepositorioCuadros.Alto), pixelesBgra, RepositorioCuadros.Ancho * 4, 0);
        }

        private static SolidColorBrush CrearPincel(byte r, byte g, byte b)
        {
            SolidColorBrush p = new SolidColorBrush(Color.FromRgb(r, g, b));
            p.Freeze();
            return p;
        }
    }

    internal sealed class VentanaLink : Window
    {
        public readonly IntPtr HwndTerminal;
        public readonly string ClaveVentana;
        public readonly VistaVentanita Vista;
        public readonly List<string> SesionesIds = new List<string>();

        public bool VisibleActualmente;
        public string SesionMostradaId;
        public bool PosicionManual;
        public double ManualX;
        public double ManualY;
        public bool PosicionInicializada;

        private readonly HashSet<string> peticionesVistas = new HashSet<string>(StringComparer.Ordinal);
        private bool presionado;
        private bool presionadoEnBarra;
        private bool arrastrando;
        private bool permitirActivacion;
        private Point puntoInicioCursor;
        private double inicioVentanaX;
        private double inicioVentanaY;

        public Action<VentanaLink> AlOcultarPorUsuario;
        public Action<VentanaLink> AlTerminarArrastre;
        public Action<VentanaLink> AlCambiarTamano;
        public Action<VentanaLink> AlSoltarFoco;
        public Action<VentanaLink, string, string> AlResponderPermiso;
        public Action<VentanaLink, string, Dictionary<string, string>> AlResponderPreguntas;
        public Action<VentanaLink, string, string, bool> AlEnviarMensaje;

        public bool EstaOcupadaParaAcomodo
        {
            get { return presionado || arrastrando || Vista.TieneCampoEnfocado(); }
        }

        public bool TienePeticionActiva
        {
            get { return Vista.TienePeticionActiva; }
        }

        public VentanaLink(IntPtr hwndTerminal, RepositorioCuadros cuadrosCompartidos)
        {
            HwndTerminal = hwndTerminal;
            ClaveVentana = hwndTerminal.ToInt64().ToString(CultureInfo.InvariantCulture);
            Vista = new VistaVentanita(cuadrosCompartidos, false);

            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            Topmost = true;
            ShowInTaskbar = false;
            ShowActivated = false;
            ResizeMode = ResizeMode.NoResize;
            SizeToContent = SizeToContent.WidthAndHeight;
            Content = Vista.Raiz;

            Vista.AlResponderPermiso = delegate(string id, string decision)
            {
                if (AlResponderPermiso != null) AlResponderPermiso(this, id, decision);
            };
            Vista.AlResponderPreguntas = delegate(string id, Dictionary<string, string> respuestas)
            {
                if (AlResponderPreguntas != null) AlResponderPreguntas(this, id, respuestas);
            };
            Vista.AlAbrirTerminal = delegate { RestaurarTerminal(); };
            Vista.AlOcultar = delegate
            {
                if (AlOcultarPorUsuario != null) AlOcultarPorUsuario(this);
            };
            Vista.AlEnviarMensaje = delegate(string sesion, string texto, bool esSugerida)
            {
                if (AlEnviarMensaje != null) AlEnviarMensaje(this, sesion, texto, esSugerida);
            };
            Vista.AlPedirFocoCampo = ActivarParaEscribir;
            Vista.AlSoltarFocoCampo = DesactivarEscritura;

            Vista.AplicarDatos(new DatosEstado());

            Vista.Tarjeta.MouseLeftButtonDown += AlPresionarArrastre;
            Vista.Raiz.MouseMove += AlMoverArrastre;
            Vista.Raiz.MouseLeftButtonUp += AlSoltarArrastre;
            Vista.Raiz.LostMouseCapture += AlPerderCaptura;

            SourceInitialized += AlInicializarFuente;
            Deactivated += delegate { DesactivarEscritura(); };
            SizeChanged += delegate
            {
                if (AlCambiarTamano != null) AlCambiarTamano(this);
            };
        }

        public double ObtenerAnchoActual()
        {
            return ActualWidth > 0 ? ActualWidth : VistaVentanita.AnchoTarjeta;
        }

        public double ObtenerAltoActual()
        {
            return ActualHeight > 0 ? ActualHeight : 220;
        }

        public void AplicarSesiones(IList<DatosSesion> sesionesVentana)
        {
            SesionesIds.Clear();
            if (sesionesVentana != null)
            {
                for (int i = 0; i < sesionesVentana.Count; i++)
                {
                    if (!string.IsNullOrEmpty(sesionesVentana[i].Id))
                    {
                        SesionesIds.Add(sesionesVentana[i].Id);
                    }
                }
            }

            DatosSesion elegida = ReglasSesiones.ElegirSesion(
                sesionesVentana,
                SesionMostradaId,
                Vista.EstaBloqueadaParaCambioSesion);
            if (elegida == null) return;

            bool cambioSesion = !string.IsNullOrEmpty(SesionMostradaId) &&
                !string.Equals(SesionMostradaId, elegida.Id, StringComparison.OrdinalIgnoreCase);
            SesionMostradaId = elegida.Id;

            DatosEstado baseDatos = elegida.Datos ?? new DatosEstado();
            string metaFinal = ReglasSesiones.AgregarConteoSesiones(baseDatos.Meta, sesionesVentana.Count);
            if (ReglasCompacta.DebeAbrirPorPeticion(Vista.EstaCompacta, baseDatos.Peticion, peticionesVistas))
            {
                Vista.EstablecerCompacta(false);
            }
            Vista.AplicarDatos(baseDatos.ClonarConMeta(metaFinal));
            if (cambioSesion)
            {
                Vista.ActivarProteccionMovimiento();
            }
        }

        public void AplicarSinConexion()
        {
            Vista.AplicarDatos(DatosEstado.SinConexion());
        }

        public void MoverAutomaticamente(double x, double y)
        {
            if (VisibleActualmente && PosicionInicializada)
            {
                double dx = Math.Abs(x - Left);
                double dy = Math.Abs(y - Top);
                if (dx >= 8.0 || dy >= 8.0)
                {
                    Vista.ActivarProteccionMovimiento();
                }
            }
            Left = x;
            Top = y;
            PosicionInicializada = true;
        }

        public void MostrarVentana()
        {
            if (VisibleActualmente) return;
            VisibleActualmente = true;
            try
            {
                Show();
                Vista.AlMostrarVentana();
            }
            catch { }
        }

        public void OcultarVentana()
        {
            if (!VisibleActualmente) return;
            VisibleActualmente = false;
            PosicionManual = false;
            PosicionInicializada = false;
            peticionesVistas.Clear();
            try
            {
                Vista.EstablecerCompacta(false);
                DesactivarEscritura();
                Hide();
            }
            catch { }
        }

        public void AvanzarCuadro()
        {
            if (!VisibleActualmente || Vista.EstaCompacta) return;
            try { Vista.AvanzarCuadro(); } catch { }
        }

        public void RestaurarTerminal()
        {
            try
            {
                if (HwndTerminal != IntPtr.Zero && Win32.IsWindow(HwndTerminal))
                {
                    Win32.ShowWindow(HwndTerminal, Win32.SW_RESTORE);
                    Win32.SetForegroundWindow(HwndTerminal);
                }
            }
            catch { }
        }

        public Rect ObtenerAreaMonitorMasCercano(double x, double y, double ancho, double alto)
        {
            try
            {
                PresentationSource fuente = PresentationSource.FromVisual(this);
                if (fuente != null && fuente.CompositionTarget != null)
                {
                    Matrix aDispositivo = fuente.CompositionTarget.TransformToDevice;
                    Matrix desdeDispositivo = fuente.CompositionTarget.TransformFromDevice;

                    Point supIzqFis = aDispositivo.Transform(new Point(x, y));
                    Point infDerFis = aDispositivo.Transform(new Point(x + ancho, y + alto));

                    Win32.RECT rectFisico = new Win32.RECT();
                    rectFisico.Left = (int)Math.Round(supIzqFis.X);
                    rectFisico.Top = (int)Math.Round(supIzqFis.Y);
                    rectFisico.Right = (int)Math.Round(infDerFis.X);
                    rectFisico.Bottom = (int)Math.Round(infDerFis.Y);

                    IntPtr hMonitor = Win32.MonitorFromRect(ref rectFisico, Win32.MONITOR_DEFAULTTONEAREST);
                    if (hMonitor != IntPtr.Zero)
                    {
                        Win32.MONITORINFO info = new Win32.MONITORINFO();
                        info.cbSize = Marshal.SizeOf(typeof(Win32.MONITORINFO));
                        if (Win32.GetMonitorInfo(hMonitor, ref info))
                        {
                            Point trabajoSupIzq = desdeDispositivo.Transform(new Point(info.rcWork.Left, info.rcWork.Top));
                            Point trabajoInfDer = desdeDispositivo.Transform(new Point(info.rcWork.Right, info.rcWork.Bottom));
                            if (trabajoInfDer.X > trabajoSupIzq.X && trabajoInfDer.Y > trabajoSupIzq.Y)
                            {
                                return new Rect(trabajoSupIzq, trabajoInfDer);
                            }
                        }
                    }
                }
            }
            catch { }
            return SystemParameters.WorkArea;
        }

        private void AlInicializarFuente(object sender, EventArgs e)
        {
            try
            {
                IntPtr hwnd = new WindowInteropHelper(this).Handle;
                int estilo = Win32.GetWindowLong(hwnd, Win32.GWL_EXSTYLE);
                estilo |= Win32.WS_EX_NOACTIVATE | Win32.WS_EX_TOOLWINDOW;
                Win32.SetWindowLong(hwnd, Win32.GWL_EXSTYLE, estilo);

                HwndSource fuente = HwndSource.FromHwnd(hwnd);
                if (fuente != null)
                {
                    fuente.AddHook(FiltroMensajes);
                }
            }
            catch { }
        }

        private IntPtr FiltroMensajes(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
        {
            if (msg == Win32.WM_MOUSEACTIVATE && !permitirActivacion)
            {
                handled = true;
                return new IntPtr(Win32.MA_NOACTIVATE);
            }
            return IntPtr.Zero;
        }

        private void ActivarParaEscribir(TextBox campo)
        {
            try
            {
                permitirActivacion = true;
                IntPtr hwnd = new WindowInteropHelper(this).Handle;
                if (hwnd != IntPtr.Zero)
                {
                    int estilo = Win32.GetWindowLong(hwnd, Win32.GWL_EXSTYLE);
                    estilo &= ~Win32.WS_EX_NOACTIVATE;
                    Win32.SetWindowLong(hwnd, Win32.GWL_EXSTYLE, estilo);
                    Win32.SetForegroundWindow(hwnd);
                }
                Activate();
                if (campo != null)
                {
                    campo.Focus();
                    Keyboard.Focus(campo);
                }
            }
            catch { }
        }

        private void DesactivarEscritura()
        {
            try
            {
                permitirActivacion = false;
                Keyboard.ClearFocus();
                FocusManager.SetFocusedElement(this, null);
                IntPtr hwnd = new WindowInteropHelper(this).Handle;
                if (hwnd != IntPtr.Zero)
                {
                    int estilo = Win32.GetWindowLong(hwnd, Win32.GWL_EXSTYLE);
                    estilo |= Win32.WS_EX_NOACTIVATE;
                    Win32.SetWindowLong(hwnd, Win32.GWL_EXSTYLE, estilo);
                }
            }
            catch { }
            if (AlSoltarFoco != null) AlSoltarFoco(this);
        }

        private void AlPresionarArrastre(object sender, MouseButtonEventArgs e)
        {
            if (e.Handled) return;
            DependencyObject origen = e.OriginalSource as DependencyObject;
            if (Vista.EsZonaInteractiva(origen)) return;
            e.Handled = true;
            try
            {
                presionado = true;
                presionadoEnBarra = Vista.EstaEnBarra(origen);
                arrastrando = false;
                puntoInicioCursor = ObtenerCursorEnDip();
                inicioVentanaX = Left;
                inicioVentanaY = Top;
                Vista.Raiz.CaptureMouse();
            }
            catch
            {
                presionado = false;
                presionadoEnBarra = false;
                arrastrando = false;
            }
        }

        private void AlMoverArrastre(object sender, MouseEventArgs e)
        {
            if (!presionado) return;
            try
            {
                if (e.LeftButton != MouseButtonState.Pressed)
                {
                    TerminarArrastreSinAbrir();
                    return;
                }

                Point actual = ObtenerCursorEnDip();
                double dx = actual.X - puntoInicioCursor.X;
                double dy = actual.Y - puntoInicioCursor.Y;

                if (!arrastrando)
                {
                    if (!ReglasPosicion.EsArrastre(
                        dx,
                        dy,
                        SystemParameters.MinimumHorizontalDragDistance,
                        SystemParameters.MinimumVerticalDragDistance))
                    {
                        return;
                    }
                    arrastrando = true;
                    AplicarCursorArrastre(true);
                }

                Left = inicioVentanaX + dx;
                Top = inicioVentanaY + dy;
                PosicionInicializada = true;
            }
            catch { }
        }

        private void AlSoltarArrastre(object sender, MouseButtonEventArgs e)
        {
            if (!presionado) return;
            e.Handled = true;
            bool fueArrastre = arrastrando;
            bool fueEnBarra = presionadoEnBarra;
            presionado = false;
            presionadoEnBarra = false;
            arrastrando = false;
            AplicarCursorArrastre(false);
            try
            {
                if (Vista.Raiz.IsMouseCaptured) Vista.Raiz.ReleaseMouseCapture();
            }
            catch { }

            if (fueArrastre)
            {
                FinalizarArrastre();
            }
            else if (!fueEnBarra)
            {
                RestaurarTerminal();
            }
        }

        private void AlPerderCaptura(object sender, MouseEventArgs e)
        {
            TerminarArrastreSinAbrir();
        }

        private void TerminarArrastreSinAbrir()
        {
            if (!presionado) return;
            bool fueArrastre = arrastrando;
            presionado = false;
            presionadoEnBarra = false;
            arrastrando = false;
            AplicarCursorArrastre(false);
            try
            {
                if (Vista.Raiz.IsMouseCaptured) Vista.Raiz.ReleaseMouseCapture();
            }
            catch { }

            if (fueArrastre)
            {
                FinalizarArrastre();
            }
        }

        private void AplicarCursorArrastre(bool moviendo)
        {
            try
            {
                Vista.Raiz.Cursor = moviendo ? Cursors.SizeAll : null;
                Vista.AplicarCursorArrastre(moviendo);
            }
            catch { }
        }

        private void FinalizarArrastre()
        {
            try
            {
                double ancho = ObtenerAnchoActual();
                double alto = ObtenerAltoActual();
                Rect areaMonitor = ObtenerAreaMonitorMasCercano(Left, Top, ancho, alto);
                Point ajustado = ReglasPosicion.AjustarDentroDeArea(Left, Top, ancho, alto, areaMonitor);
                Left = ajustado.X;
                Top = ajustado.Y;
                PosicionInicializada = true;
            }
            catch { }
            if (AlTerminarArrastre != null) AlTerminarArrastre(this);
        }

        private Point ObtenerCursorEnDip()
        {
            Win32.POINT pt;
            if (!Win32.GetCursorPos(out pt)) return new Point(0, 0);
            Point fisico = new Point(pt.X, pt.Y);
            PresentationSource fuente = PresentationSource.FromVisual(this);
            if (fuente != null && fuente.CompositionTarget != null)
            {
                return fuente.CompositionTarget.TransformFromDevice.Transform(fisico);
            }
            return fisico;
        }
    }

    internal sealed class Coordinador
    {
        private readonly int puerto;
        private readonly string rutaPosicion;
        private readonly Dispatcher dispatcher;
        private readonly RepositorioCuadros cuadros;
        private readonly DispatcherTimer timerTerminales;
        private readonly DispatcherTimer timerConsulta;
        private readonly DispatcherTimer timerAnimacion;
        private readonly DispatcherTimer timerReintento;

        private readonly Dictionary<IntPtr, VentanaLink> ventanas = new Dictionary<IntPtr, VentanaLink>();
        private readonly HashSet<IntPtr> ocultadasPorUsuario = new HashSet<IntPtr>();
        private readonly HashSet<IntPtr> minimizadasPrevias = new HashSet<IntPtr>();
        private List<DatosSesion> ultimasSesiones = new List<DatosSesion>();

        private bool consultando;
        private int fallosSeguidos;
        private int reintentosRestantes;
        private bool acomodoPendiente;
        private Rect ultimaArea = Rect.Empty;

        private bool tienePosicionGuardada;
        private double derechaGuardada;
        private double abajoGuardada;

        public Coordinador(int puerto, string carpetaRecursos, Dispatcher dispatcher)
        {
            this.puerto = puerto;
            this.dispatcher = dispatcher;
            rutaPosicion = string.IsNullOrEmpty(carpetaRecursos)
                ? null
                : System.IO.Path.Combine(carpetaRecursos, "posicion.json");
            cuadros = new RepositorioCuadros(carpetaRecursos);
            CargarPosicionGuardada();

            SystemEvents.DisplaySettingsChanged += AlCambiarPantalla;

            timerTerminales = new DispatcherTimer(DispatcherPriority.Normal, dispatcher);
            timerTerminales.Interval = TimeSpan.FromMilliseconds(400);
            timerTerminales.Tick += delegate { RevisarTerminales(); };

            timerConsulta = new DispatcherTimer(DispatcherPriority.Normal, dispatcher);
            timerConsulta.Interval = TimeSpan.FromSeconds(2);
            timerConsulta.Tick += delegate { ConsultarPanel(); };

            timerReintento = new DispatcherTimer(DispatcherPriority.Normal, dispatcher);
            timerReintento.Interval = TimeSpan.FromMilliseconds(700);
            timerReintento.Tick += delegate
            {
                timerReintento.Stop();
                if (minimizadasPrevias.Count > 0)
                {
                    ConsultarPanel();
                }
            };

            timerAnimacion = new DispatcherTimer(DispatcherPriority.Normal, dispatcher);
            timerAnimacion.Interval = TimeSpan.FromMilliseconds(1000.0 / 12.0);
            timerAnimacion.Tick += delegate
            {
                foreach (VentanaLink v in ventanas.Values)
                {
                    v.AvanzarCuadro();
                }
            };
        }

        public void IniciarVigilancia()
        {
            timerTerminales.Start();
            RevisarTerminales();
        }

        public void DetenerTodo()
        {
            bool habiaVisible = HayAlgunaVisible();
            try { timerTerminales.Stop(); } catch { }
            try { timerConsulta.Stop(); } catch { }
            try { timerReintento.Stop(); } catch { }
            try { timerAnimacion.Stop(); } catch { }
            try { SystemEvents.DisplaySettingsChanged -= AlCambiarPantalla; } catch { }

            List<VentanaLink> copia = new List<VentanaLink>(ventanas.Values);
            ventanas.Clear();
            ocultadasPorUsuario.Clear();
            minimizadasPrevias.Clear();
            for (int i = 0; i < copia.Count; i++)
            {
                try
                {
                    copia[i].OcultarVentana();
                    copia[i].Close();
                }
                catch { }
            }

            if (habiaVisible)
            {
                MandarSoltar(null, true);
            }
        }

        private bool HayAlgunaVisible()
        {
            foreach (VentanaLink v in ventanas.Values)
            {
                if (v.VisibleActualmente) return true;
            }
            return false;
        }

        private bool HayAlgunaOcupadaParaAcomodo()
        {
            foreach (VentanaLink v in ventanas.Values)
            {
                if (v.VisibleActualmente && v.EstaOcupadaParaAcomodo) return true;
            }
            return false;
        }

        private void AlCambiarPantalla(object sender, EventArgs e)
        {
            try
            {
                dispatcher.BeginInvoke(new Action(AcomodarVentanas));
            }
            catch { }
        }

        private void RevisarTerminales()
        {
            try
            {
                HashSet<IntPtr> todasTerminales = new HashSet<IntPtr>();
                HashSet<IntPtr> minimizadas = new HashSet<IntPtr>();
                StringBuilder clase = new StringBuilder(128);

                Win32.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
                {
                    try
                    {
                        if (!Win32.IsWindowVisible(hWnd)) return true;
                        clase.Length = 0;
                        int n = Win32.GetClassName(hWnd, clase, clase.Capacity);
                        if (n <= 0) return true;
                        string nombre = clase.ToString();
                        if (!string.Equals(nombre, "CASCADIA_HOSTING_WINDOW_CLASS", StringComparison.Ordinal) &&
                            !string.Equals(nombre, "ConsoleWindowClass", StringComparison.Ordinal))
                        {
                            return true;
                        }
                        todasTerminales.Add(hWnd);
                        if (Win32.IsIconic(hWnd))
                        {
                            minimizadas.Add(hWnd);
                        }
                    }
                    catch { }
                    return true;
                }, IntPtr.Zero);

                // Cerrar y olvidar Links de terminales que ya no existen.
                List<IntPtr> cerradas = new List<IntPtr>();
                foreach (IntPtr h in ventanas.Keys)
                {
                    if (!todasTerminales.Contains(h)) cerradas.Add(h);
                }
                for (int i = 0; i < cerradas.Count; i++)
                {
                    IntPtr h = cerradas[i];
                    VentanaLink v = ventanas[h];
                    ventanas.Remove(h);
                    ocultadasPorUsuario.Remove(h);
                    List<string> idsSoltar = v.VisibleActualmente ? new List<string>(v.SesionesIds) : null;
                    try
                    {
                        v.OcultarVentana();
                        v.Close();
                    }
                    catch { }
                    if (idsSoltar != null && idsSoltar.Count > 0)
                    {
                        MandarSoltar(idsSoltar, false);
                    }
                }

                // Olvidar ocultamientos de terminales que se cerraron o se volvieron a abrir.
                List<IntPtr> limpiarOcultas = new List<IntPtr>();
                foreach (IntPtr h in ocultadasPorUsuario)
                {
                    if (!todasTerminales.Contains(h) || !minimizadas.Contains(h))
                    {
                        limpiarOcultas.Add(h);
                    }
                }
                for (int i = 0; i < limpiarOcultas.Count; i++)
                {
                    ocultadasPorUsuario.Remove(limpiarOcultas[i]);
                }

                List<IntPtr> recienMinimizadas = new List<IntPtr>();
                foreach (IntPtr h in minimizadas)
                {
                    if (!minimizadasPrevias.Contains(h))
                    {
                        recienMinimizadas.Add(h);
                    }
                }

                minimizadasPrevias.Clear();
                foreach (IntPtr h in minimizadas)
                {
                    minimizadasPrevias.Add(h);
                }

                SincronizarVentanas();

                if (minimizadasPrevias.Count > 0)
                {
                    if (!timerConsulta.IsEnabled)
                    {
                        ActualizarIntervaloConsulta();
                        timerConsulta.Start();
                    }
                    if (recienMinimizadas.Count > 0)
                    {
                        if (AlgunaMinimizadaSinSesionConocida())
                        {
                            reintentosRestantes = 6;
                        }
                        ConsultarPanel();
                    }
                    if (SystemParameters.WorkArea != ultimaArea)
                    {
                        AcomodarVentanas();
                    }
                }
                else
                {
                    timerConsulta.Stop();
                    timerReintento.Stop();
                    timerAnimacion.Stop();
                    reintentosRestantes = 0;
                }

                if (acomodoPendiente && !HayAlgunaOcupadaParaAcomodo())
                {
                    AcomodarVentanas();
                }
            }
            catch { }
        }

        private bool AlgunaMinimizadaSinSesionConocida()
        {
            Dictionary<string, List<DatosSesion>> porVentana = AgruparSesionesPorVentana();
            foreach (IntPtr h in minimizadasPrevias)
            {
                if (ocultadasPorUsuario.Contains(h)) continue;
                string clave = h.ToInt64().ToString(CultureInfo.InvariantCulture);
                List<DatosSesion> lista;
                if (!porVentana.TryGetValue(clave, out lista) || lista.Count == 0)
                {
                    return true;
                }
            }
            return false;
        }

        private Dictionary<string, List<DatosSesion>> AgruparSesionesPorVentana()
        {
            Dictionary<string, List<DatosSesion>> mapa = new Dictionary<string, List<DatosSesion>>(StringComparer.Ordinal);
            if (ultimasSesiones == null) return mapa;
            for (int i = 0; i < ultimasSesiones.Count; i++)
            {
                DatosSesion s = ultimasSesiones[i];
                if (s == null || string.IsNullOrEmpty(s.Ventana)) continue;
                List<DatosSesion> lista;
                if (!mapa.TryGetValue(s.Ventana, out lista))
                {
                    lista = new List<DatosSesion>();
                    mapa[s.Ventana] = lista;
                }
                lista.Add(s);
            }
            return mapa;
        }

        private VentanaLink ObtenerOCrearVentana(IntPtr hwnd)
        {
            VentanaLink v;
            if (ventanas.TryGetValue(hwnd, out v)) return v;

            v = new VentanaLink(hwnd, cuadros);
            v.AlOcultarPorUsuario = AlOcultarPorUsuario;
            v.AlTerminarArrastre = AlTerminarArrastre;
            v.AlCambiarTamano = delegate { AcomodarVentanas(); };
            v.AlSoltarFoco = delegate
            {
                if (acomodoPendiente && !HayAlgunaOcupadaParaAcomodo())
                {
                    AcomodarVentanas();
                }
            };
            v.AlResponderPermiso = EnviarRespuestaPermiso;
            v.AlResponderPreguntas = EnviarRespuestaPreguntas;
            v.AlEnviarMensaje = EnviarMensaje;
            ventanas[hwnd] = v;
            return v;
        }

        private void SincronizarVentanas()
        {
            Dictionary<string, List<DatosSesion>> porVentana = AgruparSesionesPorVentana();
            bool cambioVisibilidad = false;

            foreach (IntPtr hwnd in minimizadasPrevias)
            {
                string clave = hwnd.ToInt64().ToString(CultureInfo.InvariantCulture);
                List<DatosSesion> sesionesDeEsta;
                bool tieneClaude = porVentana.TryGetValue(clave, out sesionesDeEsta) && sesionesDeEsta.Count > 0;
                bool ocultada = ocultadasPorUsuario.Contains(hwnd);

                bool limpiar;
                bool debeMostrar = ReglasVisibilidad.DebeMostrarseVentana(true, tieneClaude, ocultada, out limpiar);
                if (limpiar) ocultadasPorUsuario.Remove(hwnd);

                if (debeMostrar)
                {
                    VentanaLink v = ObtenerOCrearVentana(hwnd);
                    v.AplicarSesiones(sesionesDeEsta);
                    if (!v.VisibleActualmente)
                    {
                        cambioVisibilidad = true;
                        v.MostrarVentana();
                    }
                }
                else
                {
                    VentanaLink v;
                    if (ventanas.TryGetValue(hwnd, out v) && v.VisibleActualmente)
                    {
                        cambioVisibilidad = true;
                        List<string> idsSoltar = new List<string>(v.SesionesIds);
                        v.OcultarVentana();
                        if (idsSoltar.Count > 0) MandarSoltar(idsSoltar, false);
                    }
                }
            }

            // Ocultar las que correspondan a terminales que ya no están minimizadas (se abrieron).
            foreach (KeyValuePair<IntPtr, VentanaLink> par in ventanas)
            {
                if (minimizadasPrevias.Contains(par.Key)) continue;
                bool limpiar;
                ReglasVisibilidad.DebeMostrarseVentana(false, false, ocultadasPorUsuario.Contains(par.Key), out limpiar);
                if (limpiar) ocultadasPorUsuario.Remove(par.Key);

                if (par.Value.VisibleActualmente)
                {
                    cambioVisibilidad = true;
                    List<string> idsSoltar = new List<string>(par.Value.SesionesIds);
                    par.Value.OcultarVentana();
                    if (idsSoltar.Count > 0) MandarSoltar(idsSoltar, false);
                }
            }

            if (HayAlgunaVisible())
            {
                if (!timerAnimacion.IsEnabled) timerAnimacion.Start();
            }
            else
            {
                timerAnimacion.Stop();
            }

            if (cambioVisibilidad || HayAlgunaVisible())
            {
                AcomodarVentanas();
            }
            ActualizarIntervaloConsulta();
        }

        private List<VentanaLink> ObtenerVisiblesEnOrdenApi()
        {
            Dictionary<string, int> orden = new Dictionary<string, int>(StringComparer.Ordinal);
            if (ultimasSesiones != null)
            {
                for (int i = 0; i < ultimasSesiones.Count; i++)
                {
                    string vClave = ultimasSesiones[i] != null ? ultimasSesiones[i].Ventana : null;
                    if (!string.IsNullOrEmpty(vClave) && !orden.ContainsKey(vClave))
                    {
                        orden[vClave] = i;
                    }
                }
            }

            List<VentanaLink> visibles = new List<VentanaLink>();
            foreach (VentanaLink v in ventanas.Values)
            {
                if (v.VisibleActualmente) visibles.Add(v);
            }

            visibles.Sort(delegate(VentanaLink a, VentanaLink b)
            {
                int oa;
                int ob;
                if (!orden.TryGetValue(a.ClaveVentana, out oa)) oa = int.MaxValue;
                if (!orden.TryGetValue(b.ClaveVentana, out ob)) ob = int.MaxValue;
                int cmp = oa.CompareTo(ob);
                if (cmp != 0) return cmp;
                return string.Compare(a.ClaveVentana, b.ClaveVentana, StringComparison.Ordinal);
            });
            return visibles;
        }

        private void AcomodarVentanas()
        {
            if (HayAlgunaOcupadaParaAcomodo())
            {
                acomodoPendiente = true;
                return;
            }
            acomodoPendiente = false;

            List<VentanaLink> visibles = ObtenerVisiblesEnOrdenApi();
            if (visibles.Count == 0) return;

            try
            {
                Rect areaPrimaria = SystemParameters.WorkArea;
                ultimaArea = areaPrimaria;

                VentanaLink primera = visibles[0];
                double w0 = primera.ObtenerAnchoActual();
                double h0 = primera.ObtenerAltoActual();
                double derecha = tienePosicionGuardada ? derechaGuardada : (areaPrimaria.Right - ReglasPosicion.Margen);
                double abajo = tienePosicionGuardada ? abajoGuardada : (areaPrimaria.Bottom - ReglasPosicion.Margen);
                Rect areaMonitor = primera.ObtenerAreaMonitorMasCercano(derecha - w0, abajo - h0, w0, h0);

                List<VentanaLink> automaticas = new List<VentanaLink>();
                List<Size> tamanos = new List<Size>();
                List<Rect> obstaculos = new List<Rect>();

                for (int i = 0; i < visibles.Count; i++)
                {
                    VentanaLink v = visibles[i];
                    double w = v.ObtenerAnchoActual();
                    double h = v.ObtenerAltoActual();

                    if (i > 0 && v.PosicionManual)
                    {
                        Point aj = ReglasPosicion.AjustarDentroDeArea(v.ManualX, v.ManualY, w, h, areaMonitor);
                        v.ManualX = aj.X;
                        v.ManualY = aj.Y;
                        v.MoverAutomaticamente(aj.X, aj.Y);
                        obstaculos.Add(new Rect(aj.X, aj.Y, w, h));
                    }
                    else
                    {
                        automaticas.Add(v);
                        tamanos.Add(new Size(w, h));
                    }
                }

                if (automaticas.Count == 0) return;

                Point[] posiciones = ReglasPosicion.Repartir(tamanos, derecha, abajo, areaMonitor, obstaculos);
                for (int i = 0; i < automaticas.Count && i < posiciones.Length; i++)
                {
                    automaticas[i].MoverAutomaticamente(posiciones[i].X, posiciones[i].Y);
                }
            }
            catch { }
        }

        private void AlOcultarPorUsuario(VentanaLink v)
        {
            if (v == null) return;
            ocultadasPorUsuario.Add(v.HwndTerminal);
            List<string> idsSoltar = new List<string>(v.SesionesIds);
            v.OcultarVentana();
            if (idsSoltar.Count > 0)
            {
                MandarSoltar(idsSoltar, false);
            }
            if (!HayAlgunaVisible()) timerAnimacion.Stop();
            AcomodarVentanas();
            ActualizarIntervaloConsulta();
        }

        private void AlTerminarArrastre(VentanaLink v)
        {
            if (v == null) return;
            List<VentanaLink> visibles = ObtenerVisiblesEnOrdenApi();
            if (visibles.Count > 0 && visibles[0] == v)
            {
                double ancho = v.ObtenerAnchoActual();
                double alto = v.ObtenerAltoActual();
                v.PosicionManual = false;
                derechaGuardada = v.Left + ancho;
                abajoGuardada = v.Top + alto;
                tienePosicionGuardada = true;
                GuardarPosicion(derechaGuardada, abajoGuardada);
            }
            else
            {
                v.PosicionManual = true;
                v.ManualX = v.Left;
                v.ManualY = v.Top;
            }
            AcomodarVentanas();
        }

        private void ActualizarIntervaloConsulta()
        {
            bool algunaConPeticion = false;
            foreach (VentanaLink v in ventanas.Values)
            {
                if (v.VisibleActualmente && v.TienePeticionActiva)
                {
                    algunaConPeticion = true;
                    break;
                }
            }
            TimeSpan deseado = algunaConPeticion ? TimeSpan.FromSeconds(1) : TimeSpan.FromSeconds(2);
            if (timerConsulta.Interval != deseado)
            {
                timerConsulta.Interval = deseado;
            }
        }

        private List<string> RecolectarSesionesVisibles()
        {
            List<string> lista = new List<string>();
            HashSet<string> vistos = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            List<VentanaLink> visibles = ObtenerVisiblesEnOrdenApi();
            for (int i = 0; i < visibles.Count; i++)
            {
                List<string> ids = visibles[i].SesionesIds;
                for (int j = 0; j < ids.Count; j++)
                {
                    string id = ids[j];
                    if (!string.IsNullOrEmpty(id) && vistos.Add(id))
                    {
                        lista.Add(id);
                    }
                }
            }
            return lista;
        }

        private void ConsultarPanel()
        {
            if (minimizadasPrevias.Count == 0 || consultando) return;
            consultando = true;

            List<string> visibles = RecolectarSesionesVisibles();
            string url = "http://127.0.0.1:" + puerto + "/api/ventanita";
            if (visibles.Count > 0)
            {
                url += "?visibles=" + Uri.EscapeDataString(string.Join(",", visibles.ToArray()));
            }

            ThreadPool.QueueUserWorkItem(delegate
            {
                RespuestaPanel resultado = null;
                bool ok = false;
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                    req.Method = "GET";
                    req.Proxy = null;
                    req.Timeout = 5000;
                    req.ReadWriteTimeout = 5000;
                    req.KeepAlive = false;
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    {
                        if (resp.StatusCode == HttpStatusCode.OK)
                        {
                            Stream stream = resp.GetResponseStream();
                            if (stream != null)
                            {
                                using (StreamReader lector = new StreamReader(stream, Encoding.UTF8))
                                {
                                    string cuerpo = lector.ReadToEnd();
                                    resultado = RespuestaPanel.DesdeJson(cuerpo);
                                    ok = true;
                                }
                            }
                        }
                    }
                }
                catch
                {
                    ok = false;
                }

                try
                {
                    dispatcher.BeginInvoke(new Action(delegate
                    {
                        consultando = false;
                        if (ok && resultado != null)
                        {
                            fallosSeguidos = 0;
                            ultimasSesiones = resultado.Sesiones ?? new List<DatosSesion>();
                            SincronizarVentanas();
                            if (minimizadasPrevias.Count > 0 && AlgunaMinimizadaSinSesionConocida() && reintentosRestantes > 0)
                            {
                                reintentosRestantes--;
                                timerReintento.Stop();
                                timerReintento.Start();
                            }
                            else
                            {
                                timerReintento.Stop();
                                reintentosRestantes = 0;
                            }
                        }
                        else
                        {
                            fallosSeguidos++;
                            if (fallosSeguidos >= 3)
                            {
                                foreach (VentanaLink v in ventanas.Values)
                                {
                                    if (v.VisibleActualmente) v.AplicarSinConexion();
                                }
                                ActualizarIntervaloConsulta();
                            }
                        }
                    }));
                }
                catch
                {
                    consultando = false;
                }
            });
        }

        private void EnviarRespuestaPermiso(VentanaLink origen, string id, string decision)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["id"] = id;
            payload["decision"] = decision;
            EnviarPostJson("/api/ventanita/respuesta", payload, 5000, delegate(bool ok, string error)
            {
                if (origen != null) origen.Vista.NotificarResultadoRespuesta(id, ok, error);
                if (ok) ConsultarPanel();
            });
        }

        private void EnviarRespuestaPreguntas(VentanaLink origen, string id, Dictionary<string, string> respuestas)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["id"] = id;
            payload["respuestas"] = respuestas;
            EnviarPostJson("/api/ventanita/respuesta", payload, 5000, delegate(bool ok, string error)
            {
                if (origen != null) origen.Vista.NotificarResultadoRespuesta(id, ok, error);
                if (ok) ConsultarPanel();
            });
        }

        private void EnviarMensaje(VentanaLink origen, string sesion, string texto, bool esSugerida)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["sesion"] = sesion;
            payload["texto"] = texto;
            EnviarPostJson("/api/ventanita/mensaje", payload, 15000, delegate(bool ok, string error)
            {
                if (origen != null) origen.Vista.NotificarResultadoMensaje(ok, error, esSugerida);
                if (ok) ConsultarPanel();
            });
        }

        private void MandarSoltar(List<string> sesiones, bool sincrono)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            if (sesiones != null)
            {
                payload["sesiones"] = sesiones;
            }
            if (sincrono)
            {
                string err;
                EjecutarPostHttp("/api/ventanita/soltar", payload, 1500, out err);
                return;
            }
            EnviarPostJson("/api/ventanita/soltar", payload, 5000, null);
        }

        private void EnviarPostJson(string ruta, Dictionary<string, object> payload, int timeoutMs, Action<bool, string> alTerminar)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                string error;
                bool ok = EjecutarPostHttp(ruta, payload, timeoutMs, out error);
                if (alTerminar != null)
                {
                    try
                    {
                        dispatcher.BeginInvoke(new Action(delegate
                        {
                            alTerminar(ok, error);
                        }));
                    }
                    catch { }
                }
            });
        }

        private bool EjecutarPostHttp(string ruta, Dictionary<string, object> payload, int timeoutMs, out string error)
        {
            error = null;
            string url = "http://127.0.0.1:" + puerto + ruta;
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                string json = ser.Serialize(payload);
                byte[] bytes = new UTF8Encoding(false).GetBytes(json);

                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "POST";
                req.Proxy = null;
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.KeepAlive = false;
                req.ContentType = "application/json; charset=utf-8";
                req.Headers.Add("X-Link", "1");
                req.ContentLength = bytes.Length;

                using (Stream reqStream = req.GetRequestStream())
                {
                    reqStream.Write(bytes, 0, bytes.Length);
                }

                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch (WebException wex)
            {
                error = LeerErrorRespuesta(wex.Response as HttpWebResponse);
                if (string.IsNullOrEmpty(error)) error = "El panel de Link no respondió.";
                return false;
            }
            catch
            {
                error = "No se pudo conectar con Link.";
                return false;
            }
        }

        private static string LeerErrorRespuesta(HttpWebResponse resp)
        {
            if (resp == null) return null;
            try
            {
                using (resp)
                {
                    Stream stream = resp.GetResponseStream();
                    if (stream == null) return null;
                    using (StreamReader lector = new StreamReader(stream, Encoding.UTF8))
                    {
                        string cuerpo = lector.ReadToEnd();
                        JavaScriptSerializer ser = new JavaScriptSerializer();
                        Dictionary<string, object> obj = ser.Deserialize<Dictionary<string, object>>(cuerpo);
                        object val;
                        if (obj != null && obj.TryGetValue("error", out val) && val != null)
                        {
                            return val.ToString();
                        }
                    }
                }
            }
            catch { }
            return null;
        }

        private void CargarPosicionGuardada()
        {
            tienePosicionGuardada = false;
            try
            {
                if (string.IsNullOrEmpty(rutaPosicion) || !File.Exists(rutaPosicion)) return;
                string json = File.ReadAllText(rutaPosicion, Encoding.UTF8);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                Dictionary<string, object> obj = ser.Deserialize<Dictionary<string, object>>(json);
                if (obj == null) return;

                double derecha;
                double abajo;
                if (IntentarLeerNumeroFinito(obj, "derecha", out derecha) &&
                    IntentarLeerNumeroFinito(obj, "abajo", out abajo))
                {
                    derechaGuardada = derecha;
                    abajoGuardada = abajo;
                    tienePosicionGuardada = true;
                }
            }
            catch
            {
                tienePosicionGuardada = false;
            }
        }

        private static bool IntentarLeerNumeroFinito(Dictionary<string, object> obj, string clave, out double valor)
        {
            valor = 0;
            object crudo;
            if (!obj.TryGetValue(clave, out crudo) || crudo == null) return false;
            if (!(crudo is int || crudo is long || crudo is double || crudo is float || crudo is decimal))
            {
                return false;
            }
            double num = Convert.ToDouble(crudo, CultureInfo.InvariantCulture);
            if (double.IsNaN(num) || double.IsInfinity(num)) return false;
            valor = num;
            return true;
        }

        private void GuardarPosicion(double derecha, double abajo)
        {
            if (string.IsNullOrEmpty(rutaPosicion)) return;
            if (double.IsNaN(derecha) || double.IsInfinity(derecha) || double.IsNaN(abajo) || double.IsInfinity(abajo))
            {
                return;
            }
            string temporal = null;
            try
            {
                string dir = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(rutaPosicion));
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                temporal = rutaPosicion + ".tmp." + Guid.NewGuid().ToString("N");
                string contenido = string.Format(
                    CultureInfo.InvariantCulture,
                    "{{\"derecha\":{0},\"abajo\":{1}}}",
                    derecha,
                    abajo);
                File.WriteAllText(temporal, contenido, new UTF8Encoding(false));
                if (File.Exists(rutaPosicion))
                {
                    File.Replace(temporal, rutaPosicion, null);
                }
                else
                {
                    File.Move(temporal, rutaPosicion);
                }
                temporal = null;
            }
            catch
            {
                // Ningún error cierra la ventanita.
            }
            finally
            {
                if (temporal != null)
                {
                    try { if (File.Exists(temporal)) File.Delete(temporal); } catch { }
                }
            }
        }
    }

    internal static class Programa
    {
        [STAThread]
        public static int Main(string[] args)
        {
            AppDomain.CurrentDomain.UnhandledException += delegate { };

            try
            {
                int puerto = 4777;
                string recursos = AppDomain.CurrentDomain.BaseDirectory;
                bool cerrar = false;
                string capturaSalida = null;
                string capturaDatos = null;
                string capturaLuego = null;
                string ajustarVentana = null;
                string ajustarArea = null;
                string repartirTamanos = null;
                string repartirAncla = null;
                string repartirArea = null;
                string reglasEntrada = null;
                string rutaSalida = null;
                int? escribirPid = null;
                string revisarConsola = null;
                string ventanasPids = null;

                for (int i = 0; i < args.Length; i++)
                {
                    string a = args[i];
                    if (a == "--puerto" && i + 1 < args.Length)
                    {
                        int p;
                        if (int.TryParse(args[++i], out p) && p > 0 && p <= 65535) puerto = p;
                    }
                    else if (a == "--recursos" && i + 1 < args.Length)
                    {
                        recursos = args[++i];
                    }
                    else if (a == "--cerrar")
                    {
                        cerrar = true;
                    }
                    else if (a == "--captura" && i + 2 < args.Length)
                    {
                        capturaSalida = args[++i];
                        capturaDatos = args[++i];
                    }
                    else if (a == "--luego" && i + 1 < args.Length)
                    {
                        capturaLuego = args[++i];
                    }
                    else if (a == "--ajustar" && i + 2 < args.Length)
                    {
                        ajustarVentana = args[++i];
                        ajustarArea = args[++i];
                    }
                    else if (a == "--repartir" && i + 1 < args.Length)
                    {
                        repartirTamanos = args[++i];
                    }
                    else if (a == "--ancla" && i + 1 < args.Length)
                    {
                        repartirAncla = args[++i];
                    }
                    else if (a == "--area" && i + 1 < args.Length)
                    {
                        repartirArea = args[++i];
                    }
                    else if (a == "--reglas" && i + 1 < args.Length)
                    {
                        reglasEntrada = args[++i];
                    }
                    else if (a == "--escribir" && i + 1 < args.Length)
                    {
                        int pidVal;
                        if (int.TryParse(args[++i], NumberStyles.Integer, CultureInfo.InvariantCulture, out pidVal))
                        {
                            escribirPid = pidVal;
                        }
                        else
                        {
                            escribirPid = -1;
                        }
                    }
                    else if (a == "--revisar-consola" && i + 1 < args.Length)
                    {
                        revisarConsola = args[++i];
                    }
                    else if (a == "--ventanas" && i + 1 < args.Length)
                    {
                        ventanasPids = args[++i];
                    }
                    else if (a == "--salida" && i + 1 < args.Length)
                    {
                        rutaSalida = args[++i];
                    }
                }

                if (revisarConsola != null && !string.IsNullOrEmpty(rutaSalida))
                {
                    return EjecutarRevisarConsola(revisarConsola, rutaSalida);
                }

                if (ventanasPids != null && !string.IsNullOrEmpty(rutaSalida))
                {
                    return EjecutarVentanas(ventanasPids, rutaSalida);
                }

                if (escribirPid.HasValue && !string.IsNullOrEmpty(rutaSalida))
                {
                    return EjecutarEscribir(escribirPid.Value, rutaSalida);
                }

                if (ajustarVentana != null && ajustarArea != null && !string.IsNullOrEmpty(rutaSalida))
                {
                    return EjecutarAjustar(ajustarVentana, ajustarArea, rutaSalida);
                }

                if (repartirTamanos != null && repartirAncla != null && repartirArea != null && !string.IsNullOrEmpty(rutaSalida))
                {
                    return EjecutarRepartir(repartirTamanos, repartirAncla, repartirArea, rutaSalida);
                }

                if (reglasEntrada != null && !string.IsNullOrEmpty(rutaSalida))
                {
                    return EjecutarReglas(reglasEntrada, rutaSalida);
                }

                if (capturaSalida != null && capturaDatos != null)
                {
                    return EjecutarCaptura(capturaSalida, capturaDatos, capturaLuego, rutaSalida, recursos);
                }

                if (cerrar)
                {
                    EjecutarCerrar(puerto);
                    return 0;
                }

                return EjecutarNormal(puerto, recursos);
            }
            catch
            {
                return 0;
            }
        }

        private static string NombreMutex(int puerto)
        {
            return "Local\\LinkVentanita-" + puerto;
        }

        private static string NombreEventoCerrar(int puerto)
        {
            return "Local\\LinkVentanitaCerrar-" + puerto;
        }

        private static bool IntentarLeerCuatroNumeros(string texto, out double a, out double b, out double c, out double d)
        {
            a = 0;
            b = 0;
            c = 0;
            d = 0;
            if (string.IsNullOrEmpty(texto)) return false;
            string[] partes = texto.Split(',');
            if (partes.Length != 4) return false;
            if (!double.TryParse(partes[0], NumberStyles.Float, CultureInfo.InvariantCulture, out a)) return false;
            if (!double.TryParse(partes[1], NumberStyles.Float, CultureInfo.InvariantCulture, out b)) return false;
            if (!double.TryParse(partes[2], NumberStyles.Float, CultureInfo.InvariantCulture, out c)) return false;
            if (!double.TryParse(partes[3], NumberStyles.Float, CultureInfo.InvariantCulture, out d)) return false;
            if (double.IsNaN(a) || double.IsInfinity(a)) return false;
            if (double.IsNaN(b) || double.IsInfinity(b)) return false;
            if (double.IsNaN(c) || double.IsInfinity(c)) return false;
            if (double.IsNaN(d) || double.IsInfinity(d)) return false;
            return true;
        }

        private static int EjecutarAjustar(string strVentana, string strArea, string rutaSalida)
        {
            double x, y, ancho, alto;
            double areaX, areaY, areaAncho, areaAlto;
            if (!IntentarLeerCuatroNumeros(strVentana, out x, out y, out ancho, out alto)) return 1;
            if (!IntentarLeerCuatroNumeros(strArea, out areaX, out areaY, out areaAncho, out areaAlto)) return 1;
            if (ancho < 0 || alto < 0 || areaAncho < 0 || areaAlto < 0) return 1;

            Point ajustado = ReglasPosicion.AjustarDentroDeArea(x, y, ancho, alto, new Rect(areaX, areaY, areaAncho, areaAlto));
            string json = string.Format(
                CultureInfo.InvariantCulture,
                "{{\"x\":{0},\"y\":{1}}}",
                ajustado.X,
                ajustado.Y);

            string dir = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(rutaSalida));
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(rutaSalida, json, new UTF8Encoding(false));
            return 0;
        }

        private static bool IntentarLeerDosNumeros(string texto, out double a, out double b)
        {
            a = 0;
            b = 0;
            if (string.IsNullOrEmpty(texto)) return false;
            string[] partes = texto.Split(',');
            if (partes.Length != 2) return false;
            if (!double.TryParse(partes[0], NumberStyles.Float, CultureInfo.InvariantCulture, out a)) return false;
            if (!double.TryParse(partes[1], NumberStyles.Float, CultureInfo.InvariantCulture, out b)) return false;
            if (double.IsNaN(a) || double.IsInfinity(a)) return false;
            if (double.IsNaN(b) || double.IsInfinity(b)) return false;
            return true;
        }

        private static int EjecutarRepartir(string strTamanos, string strAncla, string strArea, string rutaSalida)
        {
            double derecha, abajo;
            double areaX, areaY, areaAncho, areaAlto;
            if (!IntentarLeerDosNumeros(strAncla, out derecha, out abajo)) return 1;
            if (!IntentarLeerCuatroNumeros(strArea, out areaX, out areaY, out areaAncho, out areaAlto)) return 1;
            if (areaAncho < 0 || areaAlto < 0) return 1;

            List<Size> tamanos = new List<Size>();
            if (!string.IsNullOrEmpty(strTamanos))
            {
                string[] items = strTamanos.Split(',');
                for (int i = 0; i < items.Length; i++)
                {
                    string item = items[i] != null ? items[i].Trim() : "";
                    if (item.Length == 0) continue;
                    int idx = item.IndexOf('x');
                    if (idx <= 0) idx = item.IndexOf('X');
                    if (idx <= 0 || idx >= item.Length - 1) return 1;
                    double w, h;
                    if (!double.TryParse(item.Substring(0, idx), NumberStyles.Float, CultureInfo.InvariantCulture, out w)) return 1;
                    if (!double.TryParse(item.Substring(idx + 1), NumberStyles.Float, CultureInfo.InvariantCulture, out h)) return 1;
                    if (w < 0 || h < 0 || double.IsNaN(w) || double.IsNaN(h)) return 1;
                    tamanos.Add(new Size(w, h));
                }
            }

            Point[] puntos = ReglasPosicion.Repartir(tamanos, derecha, abajo, new Rect(areaX, areaY, areaAncho, areaAlto));
            List<Dictionary<string, object>> salida = new List<Dictionary<string, object>>();
            for (int i = 0; i < puntos.Length; i++)
            {
                Dictionary<string, object> p = new Dictionary<string, object>();
                p["x"] = puntos[i].X;
                p["y"] = puntos[i].Y;
                salida.Add(p);
            }

            JavaScriptSerializer ser = new JavaScriptSerializer();
            string json = ser.Serialize(salida);
            string dir = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(rutaSalida));
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(rutaSalida, json, new UTF8Encoding(false));
            return 0;
        }

        private static int EjecutarReglas(string rutaEntrada, string rutaSalida)
        {
            string jsonEntrada = File.ReadAllText(rutaEntrada, Encoding.UTF8);
            JavaScriptSerializer ser = new JavaScriptSerializer();
            Dictionary<string, object> obj = ser.Deserialize<Dictionary<string, object>>(jsonEntrada);
            if (obj == null) return 1;

            string modo = DatosEstado.LeerTexto(obj, "modo", "");
            Dictionary<string, object> salida = new Dictionary<string, object>();

            if (string.Equals(modo, "visibilidad", StringComparison.OrdinalIgnoreCase))
            {
                bool minimizada = DatosEstado.LeerBool(obj, "minimizada", false);
                bool tieneClaude = DatosEstado.LeerBool(obj, "tieneClaude", false);
                bool ocultada = DatosEstado.LeerBool(obj, "ocultada", false);
                bool limpiar;
                bool mostrar = ReglasVisibilidad.DebeMostrarseVentana(minimizada, tieneClaude, ocultada, out limpiar);
                salida["mostrar"] = mostrar;
                salida["limpiarOcultamiento"] = limpiar;
            }
            else if (string.Equals(modo, "sesion", StringComparison.OrdinalIgnoreCase))
            {
                List<DatosSesion> lista = new List<DatosSesion>();
                object crudoSes;
                if (obj.TryGetValue("sesiones", out crudoSes) && crudoSes != null)
                {
                    IEnumerable en = crudoSes as IEnumerable;
                    if (en != null && !(crudoSes is string))
                    {
                        foreach (object item in en)
                        {
                            Dictionary<string, object> sObj = item as Dictionary<string, object>;
                            DatosSesion s = DatosSesion.DesdeDiccionario(sObj);
                            if (s != null) lista.Add(s);
                        }
                    }
                }
                string actual = DatosEstado.LeerTexto(obj, "actual", "");
                bool bloqueada = DatosEstado.LeerBool(obj, "bloqueada", false);
                DatosSesion elegida = ReglasSesiones.ElegirSesion(lista, actual, bloqueada);
                salida["id"] = elegida != null ? elegida.Id : null;
                salida["meta"] = elegida != null
                    ? ReglasSesiones.AgregarConteoSesiones(elegida.Datos != null ? elegida.Datos.Meta : "", lista.Count)
                    : "";
                salida["total"] = lista.Count;
            }
            else if (string.Equals(modo, "compacta", StringComparison.OrdinalIgnoreCase))
            {
                bool compacta = DatosEstado.LeerBool(obj, "compacta", false);
                HashSet<string> vistas = new HashSet<string>(StringComparer.Ordinal);
                object crudoVistas;
                if (obj.TryGetValue("vistas", out crudoVistas) && crudoVistas != null)
                {
                    IEnumerable en = crudoVistas as IEnumerable;
                    if (en != null && !(crudoVistas is string))
                    {
                        foreach (object item in en)
                        {
                            if (item != null)
                            {
                                string s = item.ToString();
                                if (!string.IsNullOrEmpty(s)) vistas.Add(s);
                            }
                        }
                    }
                }
                DatosEstado est = DatosEstado.DesdeDiccionario(obj);
                bool abrir = ReglasCompacta.DebeAbrirPorPeticion(compacta, est.Peticion, vistas);
                salida["abrir"] = abrir;
                salida["compacta"] = abrir ? false : compacta;
                List<string> listaVistas = new List<string>(vistas);
                listaVistas.Sort(StringComparer.Ordinal);
                salida["vistas"] = listaVistas;
            }
            else
            {
                return 1;
            }

            string dir = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(rutaSalida));
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(rutaSalida, ser.Serialize(salida), new UTF8Encoding(false));
            return 0;
        }

        private static void GuardarResultadoConsola(string rutaSalida, string motivo)
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            if (motivo == null)
            {
                res["ok"] = true;
            }
            else
            {
                res["ok"] = false;
                res["motivo"] = motivo;
            }
            JavaScriptSerializer ser = new JavaScriptSerializer();
            string json = ser.Serialize(res);
            string dir = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(rutaSalida));
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(rutaSalida, json, new UTF8Encoding(false));
        }

        private static int EjecutarEscribir(int pid, string rutaSalida)
        {
            string texto = "";
            try
            {
                using (Stream stdin = Console.OpenStandardInput())
                using (StreamReader lector = new StreamReader(stdin, new UTF8Encoding(false)))
                {
                    texto = lector.ReadToEnd();
                }
            }
            catch
            {
                texto = "";
            }

            string motivo = EscritorConsola.EscribirEnProceso(pid, texto);
            GuardarResultadoConsola(rutaSalida, motivo);
            return 0;
        }

        private static string BuscarVentanaConsola(int pid)
        {
            if (pid <= 0) return null;
            try
            {
                Win32.FreeConsole();
                if (!Win32.AttachConsole((uint)pid))
                {
                    return null;
                }
                try
                {
                    IntPtr hConsola = Win32.GetConsoleWindow();
                    if (hConsola == IntPtr.Zero) return null;
                    IntPtr hRaiz = Win32.GetAncestor(hConsola, Win32.GA_ROOTOWNER);
                    if (hRaiz == IntPtr.Zero) return null;
                    StringBuilder sb = new StringBuilder(256);
                    int len = Win32.GetClassName(hRaiz, sb, sb.Capacity);
                    if (len <= 0) return null;
                    string clase = sb.ToString(0, len);
                    if (string.Equals(clase, "CASCADIA_HOSTING_WINDOW_CLASS", StringComparison.Ordinal) ||
                        string.Equals(clase, "ConsoleWindowClass", StringComparison.Ordinal))
                    {
                        return hRaiz.ToInt64().ToString(CultureInfo.InvariantCulture);
                    }
                    return null;
                }
                finally
                {
                    Win32.FreeConsole();
                }
            }
            catch
            {
                try { Win32.FreeConsole(); } catch { }
                return null;
            }
        }

        private static int EjecutarVentanas(string listaPids, string rutaSalida)
        {
            try { Win32.SetConsoleCtrlHandler(null, true); } catch { }

            Dictionary<string, object> resultado = new Dictionary<string, object>();
            if (!string.IsNullOrEmpty(listaPids))
            {
                string[] partes = listaPids.Split(',');
                for (int i = 0; i < partes.Length; i++)
                {
                    string textoPid = partes[i] != null ? partes[i].Trim() : "";
                    if (textoPid.Length == 0) continue;
                    int pid;
                    if (int.TryParse(textoPid, NumberStyles.Integer, CultureInfo.InvariantCulture, out pid) && pid > 0)
                    {
                        string clave = pid.ToString(CultureInfo.InvariantCulture);
                        if (!resultado.ContainsKey(clave))
                        {
                            resultado[clave] = BuscarVentanaConsola(pid);
                        }
                    }
                    else
                    {
                        if (!resultado.ContainsKey(textoPid))
                        {
                            resultado[textoPid] = null;
                        }
                    }
                }
            }

            JavaScriptSerializer ser = new JavaScriptSerializer();
            string json = ser.Serialize(resultado);
            string dir = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(rutaSalida));
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(rutaSalida, json, new UTF8Encoding(false));
            return 0;
        }

        private static int EjecutarRevisarConsola(string rutaEntrada, string rutaSalida)
        {
            string json = File.ReadAllText(rutaEntrada, Encoding.UTF8);
            JavaScriptSerializer ser = new JavaScriptSerializer();
            Dictionary<string, object> obj = ser.Deserialize<Dictionary<string, object>>(json);
            if (obj == null)
            {
                GuardarResultadoConsola(rutaSalida, "ocupada");
                return 0;
            }

            List<string> listaFilas = new List<string>();
            object crudoFilas;
            if (obj.TryGetValue("filas", out crudoFilas) && crudoFilas != null)
            {
                IEnumerable en = crudoFilas as IEnumerable;
                if (en != null && !(crudoFilas is string))
                {
                    foreach (object item in en)
                    {
                        listaFilas.Add(item != null ? item.ToString() : "");
                    }
                }
            }

            int cursorFila = LeerEntero(obj, "cursorFila", -1);
            int cursorColumna = LeerEntero(obj, "cursorColumna", -1);
            string fase = "antes";
            object crudoFase;
            if (obj.TryGetValue("fase", out crudoFase) && crudoFase != null)
            {
                fase = crudoFase.ToString();
            }

            string motivo;
            if (string.Equals(fase, "despues", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(fase, "enter", StringComparison.OrdinalIgnoreCase))
            {
                motivo = ReglasConsola.RevisarAntesDeEnter(listaFilas.ToArray(), cursorFila, cursorColumna);
            }
            else
            {
                motivo = ReglasConsola.RevisarAntesDeEscribir(listaFilas.ToArray(), cursorFila, cursorColumna);
            }

            GuardarResultadoConsola(rutaSalida, motivo);
            return 0;
        }

        private static int LeerEntero(Dictionary<string, object> obj, string clave, int porDefecto)
        {
            object val;
            if (!obj.TryGetValue(clave, out val) || val == null) return porDefecto;
            try
            {
                return Convert.ToInt32(val, CultureInfo.InvariantCulture);
            }
            catch
            {
                return porDefecto;
            }
        }

        private static void ProcesarColaDispatcher()
        {
            DispatcherFrame marco = new DispatcherFrame();
            Dispatcher.CurrentDispatcher.BeginInvoke(
                DispatcherPriority.ContextIdle,
                new Action(delegate { marco.Continue = false; }));
            Dispatcher.PushFrame(marco);
        }

        private static void MedirYAcomodar(Grid raiz, out int ancho, out int alto)
        {
            raiz.Measure(new Size(VistaVentanita.AnchoTarjeta, double.PositiveInfinity));
            Size tam = raiz.DesiredSize;
            ancho = Math.Max((int)VistaVentanita.AnchoTarjeta, (int)Math.Ceiling(tam.Width));
            alto = Math.Max(1, (int)Math.Ceiling(tam.Height));
            raiz.Arrange(new Rect(0, 0, ancho, alto));
            raiz.UpdateLayout();
        }

        private static int EjecutarCaptura(string rutaSalida, string rutaDatos, string rutaLuego, string rutaSalidaJson, string recursos)
        {
            string json = File.ReadAllText(rutaDatos, Encoding.UTF8);
            JavaScriptSerializer serCaptura = new JavaScriptSerializer();
            Dictionary<string, object> objCaptura = serCaptura.Deserialize<Dictionary<string, object>>(json);
            DatosEstado datos = DatosEstado.DesdeDiccionario(objCaptura);
            bool compacta = objCaptura != null && DatosEstado.LeerBool(objCaptura, "compacta", false);

            VistaVentanita vista = new VistaVentanita(recursos, true);
            vista.AplicarDatos(datos);
            vista.EstablecerCompacta(compacta);
            vista.PintarCuadroEstatico();

            Grid raiz = vista.Raiz;
            int ancho;
            int alto;
            MedirYAcomodar(raiz, out ancho, out alto);
            ProcesarColaDispatcher();
            MedirYAcomodar(raiz, out ancho, out alto);

            if (!string.IsNullOrEmpty(rutaLuego))
            {
                string jsonLuego = File.ReadAllText(rutaLuego, Encoding.UTF8);
                Dictionary<string, object> objLuego = serCaptura.Deserialize<Dictionary<string, object>>(jsonLuego);
                DatosEstado datosLuego = DatosEstado.DesdeDiccionario(objLuego);
                vista.AplicarDatos(datosLuego);
                if (objLuego != null && objLuego.ContainsKey("compacta"))
                {
                    vista.EstablecerCompacta(DatosEstado.LeerBool(objLuego, "compacta", false));
                }
                vista.PintarCuadroEstatico();
                MedirYAcomodar(raiz, out ancho, out alto);
                ProcesarColaDispatcher();
                MedirYAcomodar(raiz, out ancho, out alto);
            }

            RenderTargetBitmap rtb = new RenderTargetBitmap(ancho, alto, 96, 96, PixelFormats.Pbgra32);
            rtb.Render(raiz);

            PngBitmapEncoder encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(rtb));

            string dir = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(rutaSalida));
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            using (FileStream fs = new FileStream(rutaSalida, FileMode.Create, FileAccess.Write))
            {
                encoder.Save(fs);
            }

            if (!string.IsNullOrEmpty(rutaSalidaJson))
            {
                Dictionary<string, object> estado = new Dictionary<string, object>();
                estado["botonSi"] = vista.TextoBotonSi;
                estado["siActivo"] = vista.BotonSiActivo;
                JavaScriptSerializer ser = new JavaScriptSerializer();
                string dirJson = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(rutaSalidaJson));
                if (!string.IsNullOrEmpty(dirJson)) Directory.CreateDirectory(dirJson);
                File.WriteAllText(rutaSalidaJson, ser.Serialize(estado), new UTF8Encoding(false));
            }
            return 0;
        }

        private static void EjecutarCerrar(int puerto)
        {
            try
            {
                using (EventWaitHandle ev = EventWaitHandle.OpenExisting(NombreEventoCerrar(puerto)))
                {
                    ev.Set();
                }
            }
            catch
            {
                return;
            }

            try
            {
                using (Mutex m = Mutex.OpenExisting(NombreMutex(puerto)))
                {
                    bool adquirido = false;
                    try
                    {
                        adquirido = m.WaitOne(3000);
                    }
                    catch (AbandonedMutexException)
                    {
                        adquirido = true;
                    }
                    finally
                    {
                        if (adquirido)
                        {
                            try { m.ReleaseMutex(); } catch { }
                        }
                    }
                }
            }
            catch { }
        }

        private static int EjecutarNormal(int puerto, string recursos)
        {
            bool creada;
            using (Mutex mutex = new Mutex(true, NombreMutex(puerto), out creada))
            {
                if (!creada) return 0;

                EventWaitHandle eventoCerrar = null;
                RegisteredWaitHandle espera = null;
                Coordinador coordinador = null;
                try
                {
                    eventoCerrar = new EventWaitHandle(false, EventResetMode.ManualReset, NombreEventoCerrar(puerto));
                    eventoCerrar.Reset();

                    Application app = new Application();
                    app.ShutdownMode = ShutdownMode.OnExplicitShutdown;
                    app.DispatcherUnhandledException += delegate(object s, DispatcherUnhandledExceptionEventArgs e)
                    {
                        e.Handled = true;
                    };

                    coordinador = new Coordinador(puerto, recursos, app.Dispatcher);

                    espera = ThreadPool.RegisterWaitForSingleObject(
                        eventoCerrar,
                        delegate
                        {
                            try
                            {
                                app.Dispatcher.BeginInvoke(new Action(delegate
                                {
                                    try
                                    {
                                        if (coordinador != null) coordinador.DetenerTodo();
                                        app.Shutdown();
                                    }
                                    catch { }
                                }));
                            }
                            catch { }
                        },
                        null,
                        -1,
                        true);

                    coordinador.IniciarVigilancia();
                    app.Run();
                }
                finally
                {
                    try { if (coordinador != null) coordinador.DetenerTodo(); } catch { }
                    try { if (espera != null) espera.Unregister(null); } catch { }
                    try { if (eventoCerrar != null) eventoCerrar.Close(); } catch { }
                    try { mutex.ReleaseMutex(); } catch { }
                }
            }
            return 0;
        }
    }
}
