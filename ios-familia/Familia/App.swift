// App da família (iPhone): abre o app web da família e, depois de logado, manda a
// localização pro servidor de vez em quando — mesmo com o app fechado ou a tela apagada —
// pra sempre aparecer no mapa pra família, sem precisar abrir o app.
import SwiftUI
import WebKit
import CoreLocation
import UserNotifications

let SERVIDOR = URL(string: "https://familia-app-mznd.onrender.com")!
let FUNDO = UIColor(red: 0.969, green: 0.973, blue: 0.973, alpha: 1) // mesmo tom de fundo do app web
let VERSAO = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "1.0"

/// Se a pessoa fechar o app (arrastar pra cima) depois de logar com "Sempre" permitido,
/// o iPhone o reabre escondido quando ela se desloca e a localização volta a ser enviada sozinha.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ app: UIApplication, didFinishLaunchingWithOptions op: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        Rastreio.shared.restaurar()
        return true
    }
}

@main
struct FamiliaApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var delegate
    var body: some Scene {
        WindowGroup {
            WebTela().background(Color(FUNDO).ignoresSafeArea())
        }
    }
}

struct WebTela: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebController { WebController() }
    func updateUIViewController(_ vc: WebController, context: Context) {}
}

/// Recebe as mensagens da página sem prender o WebController (evita ciclo de memória).
final class Mensageiro: NSObject, WKScriptMessageHandler {
    weak var alvo: WKScriptMessageHandler?
    init(_ alvo: WKScriptMessageHandler) { self.alvo = alvo }
    func userContentController(_ uc: WKUserContentController, didReceive m: WKScriptMessage) { alvo?.userContentController(uc, didReceive: m) }
}

final class WebController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var web: WKWebView!

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = FUNDO
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.applicationNameForUserAgent = "FamiliaApp/\(VERSAO) Mobile/15E148 Safari/604.1"
        cfg.userContentController.add(Mensageiro(self), name: "familia")

        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = FUNDO
        web.scrollView.backgroundColor = FUNDO
        web.allowsBackForwardNavigationGestures = true
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        abrir()
    }

    private func abrir() { web.load(URLRequest(url: SERVIDOR)) }

    // mensagens da página (login feito / saiu da conta)
    func userContentController(_ uc: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let d = m.body as? [String: Any], let acao = d["acao"] as? String else { return }
        switch acao {
        case "logado":
            // Pega o cookie de sessão que o WKWebView acabou de ganhar no login e guarda
            // pra conseguir mandar localização em segundo plano (sem abrir o app).
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
                if let c = cookies.first(where: { $0.name == "familia_session" }) {
                    Rastreio.shared.guardarCookie("\(c.name)=\(c.value)")
                    Rastreio.shared.pedirPermissao()
                    Alarmes.pedirPermissao()
                }
            }
        case "saiu":
            Rastreio.shared.guardarCookie(nil)
        case "eventos":
            // A página manda a lista de eventos (com hora marcada) toda vez que recarrega a
            // agenda. Reagenda as notificações locais do sistema — essas disparam mesmo com
            // o app fechado, diferente do alarme sonoro que só toca com a página aberta.
            if let lista = d["lista"] as? [[String: Any]] { Alarmes.reagendar(lista) }
        default: break
        }
    }

    private func ehNosso(_ u: URL) -> Bool { u.scheme == "https" && u.host == SERVIDOR.host }

    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = a.request.url else { return decisionHandler(.cancel) }
        if u.scheme == "about" || u.scheme == "data" || u.scheme == "blob" { return decisionHandler(.allow) }
        if ehNosso(u) && a.targetFrame != nil { return decisionHandler(.allow) }
        UIApplication.shared.open(u)
        decisionHandler(.cancel)
    }

    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url { if ehNosso(u) { w.load(a.request) } else { UIApplication.shared.open(u) } }
        return nil
    }

    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { semInternet() }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { abrir() }

    private func semInternet() {
        web.loadHTMLString("""
        <html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
        <body style="background:#f7f8f8;color:#111b21;font:18px -apple-system,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:90vh;text-align:center;gap:16px">
        <div>Sem conexão.</div>
        <a href="\(SERVIDOR.absoluteString)" style="font-size:16px;padding:12px 22px;border-radius:12px;background:#008069;color:#fff;font-weight:bold;text-decoration:none">Tentar de novo</a></body></html>
        """, baseURL: nil)
    }

    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage msg: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: msg, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage msg: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: msg, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
}

/// Manda a localização pro servidor de vez em quando, mesmo com o app em segundo plano ou fechado.
/// Diferente de um app de entrega: aqui não precisa de precisão o tempo todo, então atualiza pouco
/// (a cada ~15 min ou 150m de deslocamento) pra economizar bateria.
final class Rastreio: NSObject, CLLocationManagerDelegate {
    static let shared = Rastreio()
    private let lm = CLLocationManager()
    private let mem = UserDefaults.standard
    private var cookie: String?
    private var ativo = false
    private var ultimoEnvio = Date.distantPast
    private var sessaoFundo: AnyObject? // iOS 17+: mantém o GPS valendo com o app em segundo plano

    override init() {
        super.init()
        lm.delegate = self
        lm.desiredAccuracy = kCLLocationAccuracyHundredMeters
        lm.distanceFilter = 150
        lm.activityType = .other
        lm.pausesLocationUpdatesAutomatically = false
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            guard let s = self, s.cookie != nil, s.autorizado else { return }
            s.lm.allowsBackgroundLocationUpdates = true
            s.lm.startUpdatingLocation()
        }
    }

    private var status: CLAuthorizationStatus { lm.authorizationStatus }
    private var autorizado: Bool { status == .authorizedAlways || status == .authorizedWhenInUse }

    func guardarCookie(_ c: String?) {
        cookie = c
        if let c = c { mem.set(c, forKey: "rastreio.cookie") } else { mem.removeObject(forKey: "rastreio.cookie"); desligar() }
    }

    /// App aberto de novo (pela pessoa ou pelo iPhone, em segundo plano): volta a rastrear se já tinha sessão salva.
    func restaurar() {
        guard let c = mem.string(forKey: "rastreio.cookie") else { return }
        cookie = c
        if autorizado { iniciar() }
    }

    func pedirPermissao() {
        guard cookie != nil else { return }
        if status == .notDetermined { lm.requestWhenInUseAuthorization() }
        else if autorizado { iniciar() }
    }

    private func iniciar() {
        guard !ativo else { return }
        lm.allowsBackgroundLocationUpdates = true
        lm.showsBackgroundLocationIndicator = true
        lm.startUpdatingLocation()
        // com "Sempre": se o app for fechado, o iPhone o reabre escondido quando a pessoa anda
        lm.startMonitoringSignificantLocationChanges()
        if #available(iOS 17.0, *), sessaoFundo == nil { sessaoFundo = CLBackgroundActivitySession() }
        ativo = true
        if status == .authorizedWhenInUse { lm.requestAlwaysAuthorization() } // iPhone pergunta "Mudar para Sempre?"
    }

    func desligar() {
        guard ativo else { return }
        lm.stopUpdatingLocation()
        lm.stopMonitoringSignificantLocationChanges()
        lm.allowsBackgroundLocationUpdates = false
        if #available(iOS 17.0, *) { (sessaoFundo as? CLBackgroundActivitySession)?.invalidate() }
        sessaoFundo = nil
        ativo = false
    }

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        if autorizado, cookie != nil { iniciar() }
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations locs: [CLLocation]) {
        guard let l = locs.last, l.horizontalAccuracy >= 0, Date().timeIntervalSince(ultimoEnvio) >= 15 * 60 else { return }
        ultimoEnvio = Date()
        mandar(l)
    }

    private func mandar(_ l: CLLocation) {
        guard let c = cookie else { return }
        var req = URLRequest(url: SERVIDOR.appendingPathComponent("api/location"), timeoutInterval: 10)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(c, forHTTPHeaderField: "Cookie")
        var corpo: [String: Any] = ["lat": l.coordinate.latitude, "lng": l.coordinate.longitude, "accuracy": Int(l.horizontalAccuracy)]
        // Velocidade em m/s (CoreLocation já filtra o ruído do GPS) — ajuda o avatar automático
        // a saber se a pessoa está parada, andando ou em veículo. -1 = GPS não sabe dizer, não manda.
        if l.speed >= 0 { corpo["speed"] = l.speed }
        req.httpBody = try? JSONSerialization.data(withJSONObject: corpo)
        var tarefa = UIBackgroundTaskIdentifier.invalid
        tarefa = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(tarefa); tarefa = .invalid }
        URLSession.shared.dataTask(with: req) { _, resp, _ in
            defer { DispatchQueue.main.async { if tarefa != .invalid { UIApplication.shared.endBackgroundTask(tarefa); tarefa = .invalid } } }
            if let cod = (resp as? HTTPURLResponse)?.statusCode, cod == 401 {
                DispatchQueue.main.async { self.guardarCookie(nil) } // sessão expirou/saiu: para de mandar
            }
        }.resume()
    }
}

/// Notificações locais dos eventos da agenda — disparam na hora marcada mesmo com o app
/// fechado ou o iPhone bloqueado, diferente do alarme sonoro da página (que só toca com
/// o app aberto). A página manda a lista toda vez que a agenda recarrega; aqui a gente
/// substitui tudo que tinha agendado pelo que chegou de novo.
enum Alarmes {
    private static let prefixo = "evento-"

    static func pedirPermissao() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    static func reagendar(_ lista: [[String: Any]]) {
        let centro = UNUserNotificationCenter.current()
        centro.getPendingNotificationRequests { pendentes in
            let idsAntigos = pendentes.map(\.identifier).filter { $0.hasPrefix(prefixo) }
            centro.removePendingNotificationRequests(withIdentifiers: idsAntigos)

            let formatador = DateFormatter()
            formatador.dateFormat = "yyyy-MM-dd HH:mm"
            formatador.timeZone = TimeZone.current

            for item in lista {
                guard let id = item["id"], let titulo = item["title"] as? String,
                      let data = item["date"] as? String, let hora = item["time"] as? String,
                      let quando = formatador.date(from: "\(data) \(hora)"), quando > Date() else { continue }

                let comp = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: quando)
                let conteudo = UNMutableNotificationContent()
                conteudo.title = "⏰ \(titulo)"
                conteudo.body = (item["notes"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Hora marcada chegou!"
                conteudo.sound = .default
                let gatilho = UNCalendarNotificationTrigger(dateMatching: comp, repeats: false)
                let pedido = UNNotificationRequest(identifier: "\(prefixo)\(id)", content: conteudo, trigger: gatilho)
                centro.add(pedido, withCompletionHandler: nil)
            }
        }
    }
}
