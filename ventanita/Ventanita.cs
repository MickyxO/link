// Ventanita nativa de Link en Windows (WPF, C# 5 / .NET Framework 4.8).
// Muestra a Link de cuerpo entero y el estado actual cuando se minimiza la terminal.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Win32;

namespace LinkVentanita
{
    internal sealed class DatosEstado
    {
        public string Animacion;
        public string Titulo;
        public string Detalle;
        public string Meta;
        public bool Atencion;

        public DatosEstado()
        {
            Animacion = "reposo";
            Titulo = "Todo bien por aquí";
            Detalle = "";
            Meta = "";
            Atencion = false;
        }

        public static DatosEstado SinConexion()
        {
            DatosEstado d = new DatosEstado();
            d.Animacion = "mareado";
            d.Titulo = "Perdí la conexión";
            d.Detalle = "El panel de Link no responde.";
            d.Meta = "";
            d.Atencion = false;
            return d;
        }

        public static DatosEstado DesdeJson(string json)
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            Dictionary<string, object> obj = ser.Deserialize<Dictionary<string, object>>(json);
            if (obj == null) return new DatosEstado();

            DatosEstado d = new DatosEstado();
            d.Animacion = LeerTexto(obj, "animacion", "reposo");
            if (d.Animacion.Length == 0) d.Animacion = "reposo";
            d.Titulo = LeerTexto(obj, "titulo", "");
            d.Detalle = LeerTexto(obj, "detalle", "");
            d.Meta = LeerTexto(obj, "meta", "");
            d.Atencion = LeerBool(obj, "atencion", false);
            return d;
        }

        private static string LeerTexto(Dictionary<string, object> obj, string clave, string porDefecto)
        {
            object val;
            if (!obj.TryGetValue(clave, out val) || val == null) return porDefecto;
            string s = val as string;
            return s != null ? s : val.ToString();
        }

        private static bool LeerBool(Dictionary<string, object> obj, string clave, bool porDefecto)
        {
            object val;
            if (!obj.TryGetValue(clave, out val) || val == null) return porDefecto;
            if (val is bool) return (bool)val;
            return porDefecto;
        }
    }

    internal static class ReglasVisibilidad
    {
        // Decisión pura sin llamadas a Windows:
        // Se muestra si hay al menos una terminal minimizada y ninguna abierta.
        // La X la oculta hasta que alguna terminal vuelva a abrirse.
        public static bool DebeMostrarse(int minimizadas, int abiertas, bool ocultadaPorUsuario, out bool limpiarOcultamiento)
        {
            if (abiertas > 0)
            {
                limpiarOcultamiento = true;
                return false;
            }
            limpiarOcultamiento = false;
            if (minimizadas <= 0) return false;
            return !ocultadaPorUsuario;
        }
    }

    internal static class ReglasPosicion
    {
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
    }

    internal sealed class RepositorioCuadros
    {
        public const int Ancho = 184;
        public const int Alto = 120;
        public const int PixelesPorCuadro = Ancho * Alto;
        public const int BytesPorCuadro = PixelesPorCuadro / 2;

        private readonly string carpetaCuadros;

        public RepositorioCuadros(string carpetaRecursos)
        {
            carpetaCuadros = System.IO.Path.Combine(carpetaRecursos ?? "", "cuadros");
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

            try
            {
                string ruta = System.IO.Path.Combine(carpetaCuadros, nombre + ".bin");
                if (File.Exists(ruta))
                {
                    byte[] bytes = File.ReadAllBytes(ruta);
                    if (bytes.Length >= BytesPorCuadro && (bytes.Length % BytesPorCuadro) == 0)
                    {
                        return bytes;
                    }
                }
            }
            catch
            {
                return null;
            }
            return null;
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
        private readonly SolidColorBrush pincelBorde = CrearPincel(0x37, 0x33, 0x2D);
        private readonly SolidColorBrush pincelAtencion = CrearPincel(0xDA, 0x57, 0x2A);
        private readonly SolidColorBrush pincelTexto = CrearPincel(0xEE, 0xE0, 0xCB);
        private readonly SolidColorBrush pincelSec = CrearPincel(0xA8, 0xA1, 0x96);

        public const double AnchoTarjeta = 260;

        private readonly RepositorioCuadros cuadros;
        private readonly WriteableBitmap bitmap;
        private readonly byte[] pixelesBgra = new byte[RepositorioCuadros.PixelesPorCuadro * 4];

        public readonly Grid Raiz;
        public readonly Border Tarjeta;
        public readonly Border BotonCerrar;
        public readonly Image ImagenLink;
        private readonly Border lineaSeparadora;
        private readonly TextBlock txtTitulo;
        private readonly TextBlock txtDetalle;
        private readonly TextBlock txtMeta;
        private readonly System.Windows.Shapes.Path iconoCerrar;

        private string animacionActual = "";
        private byte[] cuadrosActuales;
        private int totalCuadros;
        private int indiceCuadro;

        public VistaVentanita(string carpetaRecursos)
        {
            cuadros = new RepositorioCuadros(carpetaRecursos);
            bitmap = new WriteableBitmap(RepositorioCuadros.Ancho, RepositorioCuadros.Alto, 96, 96, PixelFormats.Bgra32, null);

            FontFamily fuenteUi = new FontFamily("Segoe UI");
            FontFamily fuenteTitulo = CargarFuenteTitulo(carpetaRecursos, fuenteUi);

            Raiz = new Grid();
            Raiz.Width = AnchoTarjeta;
            Raiz.Background = Brushes.Transparent;
            Raiz.SnapsToDevicePixels = true;
            Raiz.UseLayoutRounding = true;

            Tarjeta = new Border();
            Tarjeta.Width = AnchoTarjeta;
            Tarjeta.HorizontalAlignment = HorizontalAlignment.Left;
            Tarjeta.VerticalAlignment = VerticalAlignment.Top;
            Tarjeta.Background = pincelFondo;
            Tarjeta.BorderBrush = pincelBorde;
            Tarjeta.BorderThickness = new Thickness(2);
            Tarjeta.CornerRadius = new CornerRadius(4);
            Tarjeta.Cursor = Cursors.Hand;
            Tarjeta.ToolTip = "Clic para abrir la terminal. Arrastra para moverla.";

            Grid interior = new Grid();

            StackPanel contenido = new StackPanel();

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

            txtMeta = new TextBlock();
            txtMeta.FontFamily = fuenteUi;
            txtMeta.FontSize = 13;
            txtMeta.Foreground = pincelSec;
            txtMeta.TextWrapping = TextWrapping.Wrap;
            txtMeta.Margin = new Thickness(0, 8, 0, 0);

            textos.Children.Add(txtTitulo);
            textos.Children.Add(txtDetalle);
            textos.Children.Add(txtMeta);

            contenido.Children.Add(ImagenLink);
            contenido.Children.Add(lineaSeparadora);
            contenido.Children.Add(textos);

            BotonCerrar = new Border();
            BotonCerrar.Width = 28;
            BotonCerrar.Height = 28;
            BotonCerrar.Background = Brushes.Transparent;
            BotonCerrar.HorizontalAlignment = HorizontalAlignment.Right;
            BotonCerrar.VerticalAlignment = VerticalAlignment.Top;
            BotonCerrar.Margin = new Thickness(0, 4, 4, 0);
            BotonCerrar.Cursor = Cursors.Hand;
            BotonCerrar.ToolTip = "Ocultar";

            iconoCerrar = new System.Windows.Shapes.Path();
            iconoCerrar.Data = Geometry.Parse("M 9,9 L 19,19 M 19,9 L 9,19");
            iconoCerrar.Stroke = pincelSec;
            iconoCerrar.StrokeThickness = 1.8;
            iconoCerrar.StrokeStartLineCap = PenLineCap.Round;
            iconoCerrar.StrokeEndLineCap = PenLineCap.Round;
            BotonCerrar.Child = iconoCerrar;

            BotonCerrar.MouseEnter += delegate { iconoCerrar.Stroke = pincelTexto; };
            BotonCerrar.MouseLeave += delegate { iconoCerrar.Stroke = pincelSec; };

            interior.Children.Add(contenido);
            interior.Children.Add(BotonCerrar);
            Tarjeta.Child = interior;

            Raiz.Children.Add(Tarjeta);
        }

        public void AplicarDatos(DatosEstado datos)
        {
            if (datos == null) datos = new DatosEstado();

            Tarjeta.BorderBrush = datos.Atencion ? pincelAtencion : pincelBorde;

            bool hayTitulo = !string.IsNullOrEmpty(datos.Titulo);
            bool hayDetalle = !string.IsNullOrEmpty(datos.Detalle);
            bool hayMeta = !string.IsNullOrEmpty(datos.Meta);

            txtTitulo.Text = datos.Titulo ?? "";
            txtTitulo.Visibility = hayTitulo ? Visibility.Visible : Visibility.Collapsed;

            txtDetalle.Text = datos.Detalle ?? "";
            txtDetalle.Visibility = hayDetalle ? Visibility.Visible : Visibility.Collapsed;
            txtDetalle.Margin = new Thickness(0, hayTitulo ? 4 : 0, 0, 0);

            txtMeta.Text = datos.Meta ?? "";
            txtMeta.Visibility = hayMeta ? Visibility.Visible : Visibility.Collapsed;
            txtMeta.Margin = new Thickness(0, (hayTitulo || hayDetalle) ? 8 : 0, 0, 0);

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

        private void MostrarEscena(bool visible)
        {
            ImagenLink.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;
            lineaSeparadora.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;
            txtTitulo.Margin = visible ? new Thickness(0) : new Thickness(0, 0, 24, 0);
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
    }

    internal sealed class VentanaLink : Window
    {
        private readonly int puerto;
        private readonly string rutaPosicion;
        private readonly VistaVentanita vista;
        private readonly DispatcherTimer timerTerminales;
        private readonly DispatcherTimer timerConsulta;
        private readonly DispatcherTimer timerAnimacion;

        private readonly HashSet<IntPtr> minimizadasPrevias = new HashSet<IntPtr>();
        private IntPtr ultimaMinimizada = IntPtr.Zero;
        private bool ocultadaPorUsuario;
        private bool visibleActualmente;
        private bool consultando;
        private int fallosSeguidos;
        private Rect ultimaArea = Rect.Empty;

        private bool tienePosicionGuardada;
        private double derechaGuardada;
        private double abajoGuardada;
        private bool presionado;
        private bool arrastrando;
        private Point puntoInicioCursor;
        private double inicioVentanaX;
        private double inicioVentanaY;

        public VentanaLink(int puerto, string carpetaRecursos)
        {
            this.puerto = puerto;
            rutaPosicion = string.IsNullOrEmpty(carpetaRecursos)
                ? null
                : System.IO.Path.Combine(carpetaRecursos, "posicion.json");
            vista = new VistaVentanita(carpetaRecursos);
            CargarPosicionGuardada();

            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            Topmost = true;
            ShowInTaskbar = false;
            ShowActivated = false;
            ResizeMode = ResizeMode.NoResize;
            SizeToContent = SizeToContent.WidthAndHeight;
            Content = vista.Raiz;

            vista.AplicarDatos(new DatosEstado());

            vista.BotonCerrar.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
            };
            vista.BotonCerrar.MouseLeftButtonUp += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                ocultadaPorUsuario = true;
                OcultarVentana();
            };

            vista.Tarjeta.MouseLeftButtonDown += AlPresionarArrastre;
            vista.Raiz.MouseMove += AlMoverArrastre;
            vista.Raiz.MouseLeftButtonUp += AlSoltarArrastre;
            vista.Raiz.LostMouseCapture += AlPerderCaptura;

            SourceInitialized += AlInicializarFuente;
            SizeChanged += delegate { Recolocar(); };
            SystemEvents.DisplaySettingsChanged += AlCambiarPantalla;

            timerTerminales = new DispatcherTimer();
            timerTerminales.Interval = TimeSpan.FromMilliseconds(400);
            timerTerminales.Tick += delegate { RevisarTerminales(); };

            timerConsulta = new DispatcherTimer();
            timerConsulta.Interval = TimeSpan.FromSeconds(2);
            timerConsulta.Tick += delegate { ConsultarPanel(); };

            timerAnimacion = new DispatcherTimer();
            timerAnimacion.Interval = TimeSpan.FromMilliseconds(1000.0 / 12.0);
            timerAnimacion.Tick += delegate
            {
                try { vista.AvanzarCuadro(); } catch { }
            };
        }

        public void IniciarVigilancia()
        {
            timerTerminales.Start();
            RevisarTerminales();
        }

        public void DetenerTodo()
        {
            try { timerTerminales.Stop(); } catch { }
            try { timerConsulta.Stop(); } catch { }
            try { timerAnimacion.Stop(); } catch { }
            try { SystemEvents.DisplaySettingsChanged -= AlCambiarPantalla; } catch { }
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
            if (msg == Win32.WM_MOUSEACTIVATE)
            {
                handled = true;
                return new IntPtr(Win32.MA_NOACTIVATE);
            }
            return IntPtr.Zero;
        }

        private void AlCambiarPantalla(object sender, EventArgs e)
        {
            try
            {
                Dispatcher.BeginInvoke(new Action(Recolocar));
            }
            catch { }
        }

        private void AlPresionarArrastre(object sender, MouseButtonEventArgs e)
        {
            if (e.Handled) return;
            e.Handled = true;
            try
            {
                presionado = true;
                arrastrando = false;
                puntoInicioCursor = ObtenerCursorEnDip();
                inicioVentanaX = Left;
                inicioVentanaY = Top;
                vista.Raiz.CaptureMouse();
            }
            catch
            {
                presionado = false;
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
            }
            catch { }
        }

        private void AlSoltarArrastre(object sender, MouseButtonEventArgs e)
        {
            if (!presionado) return;
            e.Handled = true;
            bool fueArrastre = arrastrando;
            presionado = false;
            arrastrando = false;
            AplicarCursorArrastre(false);
            try
            {
                if (vista.Raiz.IsMouseCaptured) vista.Raiz.ReleaseMouseCapture();
            }
            catch { }

            if (fueArrastre)
            {
                FinalizarYGuardarArrastre();
            }
            else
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
            arrastrando = false;
            AplicarCursorArrastre(false);
            try
            {
                if (vista.Raiz.IsMouseCaptured) vista.Raiz.ReleaseMouseCapture();
            }
            catch { }

            if (fueArrastre)
            {
                FinalizarYGuardarArrastre();
            }
        }

        private void AplicarCursorArrastre(bool moviendo)
        {
            try
            {
                vista.Raiz.Cursor = moviendo ? Cursors.SizeAll : null;
                vista.Tarjeta.Cursor = moviendo ? Cursors.SizeAll : Cursors.Hand;
            }
            catch { }
        }

        private void FinalizarYGuardarArrastre()
        {
            try
            {
                double ancho = ActualWidth > 0 ? ActualWidth : VistaVentanita.AnchoTarjeta;
                double alto = ActualHeight > 0 ? ActualHeight : 220;
                Rect areaMonitor = ObtenerAreaMonitorMasCercano(Left, Top, ancho, alto);
                Point ajustado = ReglasPosicion.AjustarDentroDeArea(Left, Top, ancho, alto, areaMonitor);
                Left = ajustado.X;
                Top = ajustado.Y;

                derechaGuardada = Left + ancho;
                abajoGuardada = Top + alto;
                tienePosicionGuardada = true;
                GuardarPosicion(derechaGuardada, abajoGuardada);
            }
            catch { }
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

        private Rect ObtenerAreaMonitorMasCercano(double x, double y, double ancho, double alto)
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

        private void Recolocar()
        {
            if (presionado || arrastrando) return;
            try
            {
                Rect areaPrimaria = SystemParameters.WorkArea;
                ultimaArea = areaPrimaria;
                double ancho = ActualWidth > 0 ? ActualWidth : VistaVentanita.AnchoTarjeta;
                double alto = ActualHeight > 0 ? ActualHeight : 220;

                double x;
                double y;
                if (tienePosicionGuardada)
                {
                    x = derechaGuardada - ancho;
                    y = abajoGuardada - alto;
                }
                else
                {
                    x = areaPrimaria.Right - ancho - 12;
                    y = areaPrimaria.Bottom - alto - 12;
                }

                Rect areaMonitor = ObtenerAreaMonitorMasCercano(x, y, ancho, alto);
                Point ajustado = ReglasPosicion.AjustarDentroDeArea(x, y, ancho, alto, areaMonitor);
                Left = ajustado.X;
                Top = ajustado.Y;
            }
            catch { }
        }

        private void MostrarVentana()
        {
            if (visibleActualmente) return;
            visibleActualmente = true;
            try
            {
                Show();
                Recolocar();
                ConsultarPanel();
                timerConsulta.Start();
                timerAnimacion.Start();
            }
            catch { }
        }

        private void OcultarVentana()
        {
            if (!visibleActualmente) return;
            visibleActualmente = false;
            try
            {
                timerConsulta.Stop();
                timerAnimacion.Stop();
                Hide();
            }
            catch { }
        }

        private void RevisarTerminales()
        {
            if (presionado || arrastrando) return;
            try
            {
                List<IntPtr> minimizadas = new List<IntPtr>();
                int abiertas = 0;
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
                        if (Win32.IsIconic(hWnd))
                        {
                            minimizadas.Add(hWnd);
                        }
                        else
                        {
                            abiertas++;
                        }
                    }
                    catch { }
                    return true;
                }, IntPtr.Zero);

                for (int i = 0; i < minimizadas.Count; i++)
                {
                    IntPtr h = minimizadas[i];
                    if (!minimizadasPrevias.Contains(h))
                    {
                        ultimaMinimizada = h;
                    }
                }
                minimizadasPrevias.Clear();
                for (int i = 0; i < minimizadas.Count; i++)
                {
                    minimizadasPrevias.Add(minimizadas[i]);
                }
                if (minimizadas.Count > 0 && !minimizadasPrevias.Contains(ultimaMinimizada))
                {
                    ultimaMinimizada = minimizadas[0];
                }

                bool limpiar;
                bool mostrar = ReglasVisibilidad.DebeMostrarse(minimizadas.Count, abiertas, ocultadaPorUsuario, out limpiar);
                if (limpiar) ocultadaPorUsuario = false;

                if (mostrar)
                {
                    MostrarVentana();
                    if (SystemParameters.WorkArea != ultimaArea) Recolocar();
                }
                else
                {
                    OcultarVentana();
                }
            }
            catch { }
        }

        private void RestaurarTerminal()
        {
            try
            {
                IntPtr objetivo = ultimaMinimizada;
                if (objetivo == IntPtr.Zero || !Win32.IsWindow(objetivo))
                {
                    foreach (IntPtr h in minimizadasPrevias)
                    {
                        if (Win32.IsWindow(h))
                        {
                            objetivo = h;
                            break;
                        }
                    }
                }
                if (objetivo != IntPtr.Zero)
                {
                    Win32.ShowWindow(objetivo, Win32.SW_RESTORE);
                    Win32.SetForegroundWindow(objetivo);
                }
            }
            catch { }
        }

        private void ConsultarPanel()
        {
            if (!visibleActualmente || consultando) return;
            consultando = true;
            string url = "http://127.0.0.1:" + puerto + "/api/ventanita";

            ThreadPool.QueueUserWorkItem(delegate
            {
                DatosEstado resultado = null;
                bool ok = false;
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                    req.Method = "GET";
                    req.Proxy = null;
                    req.Timeout = 3000;
                    req.ReadWriteTimeout = 3000;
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
                                    resultado = DatosEstado.DesdeJson(cuerpo);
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
                    Dispatcher.BeginInvoke(new Action(delegate
                    {
                        consultando = false;
                        if (ok && resultado != null)
                        {
                            fallosSeguidos = 0;
                            vista.AplicarDatos(resultado);
                        }
                        else
                        {
                            fallosSeguidos++;
                            if (fallosSeguidos >= 3)
                            {
                                vista.AplicarDatos(DatosEstado.SinConexion());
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
                string ajustarVentana = null;
                string ajustarArea = null;
                string rutaSalida = null;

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
                    else if (a == "--ajustar" && i + 2 < args.Length)
                    {
                        ajustarVentana = args[++i];
                        ajustarArea = args[++i];
                    }
                    else if (a == "--salida" && i + 1 < args.Length)
                    {
                        rutaSalida = args[++i];
                    }
                }

                if (ajustarVentana != null && ajustarArea != null && !string.IsNullOrEmpty(rutaSalida))
                {
                    return EjecutarAjustar(ajustarVentana, ajustarArea, rutaSalida);
                }

                if (capturaSalida != null && capturaDatos != null)
                {
                    return EjecutarCaptura(capturaSalida, capturaDatos, recursos);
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

        private static int EjecutarCaptura(string rutaSalida, string rutaDatos, string recursos)
        {
            string json = File.ReadAllText(rutaDatos, Encoding.UTF8);
            DatosEstado datos = DatosEstado.DesdeJson(json);

            VistaVentanita vista = new VistaVentanita(recursos);
            vista.AplicarDatos(datos);
            vista.PintarCuadroEstatico();

            Grid raiz = vista.Raiz;
            raiz.Measure(new Size(VistaVentanita.AnchoTarjeta, double.PositiveInfinity));
            Size tam = raiz.DesiredSize;
            int ancho = Math.Max((int)VistaVentanita.AnchoTarjeta, (int)Math.Ceiling(tam.Width));
            int alto = Math.Max(1, (int)Math.Ceiling(tam.Height));
            raiz.Arrange(new Rect(0, 0, ancho, alto));
            raiz.UpdateLayout();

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
                VentanaLink ventana = null;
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

                    ventana = new VentanaLink(puerto, recursos);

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
                                        if (ventana != null) ventana.DetenerTodo();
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

                    ventana.IniciarVigilancia();
                    app.Run();
                }
                finally
                {
                    try { if (ventana != null) ventana.DetenerTodo(); } catch { }
                    try { if (espera != null) espera.Unregister(null); } catch { }
                    try { if (eventoCerrar != null) eventoCerrar.Close(); } catch { }
                    try { mutex.ReleaseMutex(); } catch { }
                }
            }
            return 0;
        }
    }
}
