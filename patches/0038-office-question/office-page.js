/* AIONDX-0038: an Office preview asks before OfficeCLI is installed. apply.js puts this file at the head of the page's big bundle, and the preview's
 * own component behind the gate made here. The core is asked first (GET /api/officecli, which only reads). A preview is started only if the core gave
 * exactly the expected answer and the program is there; the install begins only with a person's press. */
;(() => {
  const TEXTS = {
    'en-US': { ask: 'This preview needs OfficeCLI', newer: 'This preview needs a newer OfficeCLI', what: 'A free program from iOfficeAI that shows Office files. AionDX loads version {v} from GitHub ({m} MB) and checks it before it runs.', where: 'It is installed on the PC that AionDX runs on.', put: 'Install and show', cannot: 'It can\'t be installed from here.', owner: 'The person whose AionDX this is has to install it.', silent: 'OfficeCLI is installed, but it didn\'t answer in time', stuck: 'If it still doesn\'t answer, delete this file on the PC that AionDX runs on, then press “Try again”:', busy: 'Installing OfficeCLI… {p} %', again: 'Try again', load: 'The download didn\'t finish. Nothing was installed.', check: 'The download wasn\'t what AionDX expected. Nothing was installed.', write: 'OfficeCLI couldn\'t be saved. Close other Office previews and try again. Nothing was installed.', run: 'OfficeCLI doesn\'t run on this PC. Nothing was installed.', fail: 'The installation couldn\'t be started.', old: 'This preview needs the newer AionDX core', oldWhat: 'The core that is running is an older one. Update AionDX to see Office files here.', mute: 'The AionDX core hasn\'t answered yet', wait: 'Loading…' },
    'zh-CN': { ask: '此预览需要 OfficeCLI', newer: '此预览需要更新版本的 OfficeCLI', what: 'iOfficeAI 提供的免费程序，用于显示 Office 文件。AionDX 会从 GitHub 下载版本 {v}（{m} MB），并在运行前进行校验。', where: '它会安装在运行 AionDX 的电脑上。', put: '安装并显示', cannot: '无法从这里安装。', owner: '需要由此 AionDX 的所有者安装。', silent: 'OfficeCLI 已安装，但未及时响应', stuck: '如果仍无响应，请在运行 AionDX 的电脑上删除此文件，然后点击“重试”：', busy: '正在安装 OfficeCLI… {p} %', again: '重试', load: '下载未完成。未安装任何内容。', check: '下载的文件与 AionDX 预期的不符。未安装任何内容。', write: '无法保存 OfficeCLI。请关闭其他 Office 预览后重试。未安装任何内容。', run: 'OfficeCLI 无法在这台电脑上运行。未安装任何内容。', fail: '无法开始安装。', old: '此预览需要更新的 AionDX 核心', oldWhat: '当前运行的核心版本较旧。请更新 AionDX，以便在此查看 Office 文件。', mute: 'AionDX 核心尚未响应', wait: '正在加载…' },
    'zh-TW': { ask: '此預覽需要 OfficeCLI', newer: '此預覽需要較新版本的 OfficeCLI', what: 'iOfficeAI 提供的免費程式，用於顯示 Office 檔案。AionDX 會從 GitHub 下載版本 {v}（{m} MB），並在執行前進行檢查。', where: '它會安裝在執行 AionDX 的電腦上。', put: '安裝並顯示', cannot: '無法從這裡安裝。', owner: '需要由此 AionDX 的擁有者安裝。', silent: 'OfficeCLI 已安裝，但未及時回應', stuck: '如果仍無回應，請在執行 AionDX 的電腦上刪除此檔案，然後點選「再試一次」：', busy: '正在安裝 OfficeCLI… {p} %', again: '再試一次', load: '下載未完成。未安裝任何內容。', check: '下載的檔案與 AionDX 預期的不符。未安裝任何內容。', write: '無法儲存 OfficeCLI。請關閉其他 Office 預覽後再試一次。未安裝任何內容。', run: 'OfficeCLI 無法在這台電腦上執行。未安裝任何內容。', fail: '無法開始安裝。', old: '此預覽需要較新的 AionDX 核心', oldWhat: '目前執行的核心版本較舊。請更新 AionDX，以便在此檢視 Office 檔案。', mute: 'AionDX 核心尚未回應', wait: '正在載入…' },
    'ja-JP': { ask: 'このプレビューには OfficeCLI が必要です', newer: 'このプレビューには新しいバージョンの OfficeCLI が必要です', what: 'Office ファイルを表示する iOfficeAI の無料プログラムです。AionDX は GitHub からバージョン {v}（{m} MB）をダウンロードし、実行前に確認します。', where: 'AionDX を実行している PC にインストールされます。', put: 'インストールして表示', cannot: 'ここからはインストールできません。', owner: 'この AionDX の所有者がインストールする必要があります。', silent: 'OfficeCLI はインストールされていますが、時間内に応答しませんでした', stuck: 'それでも応答しない場合は、AionDX を実行している PC で次のファイルを削除してから、「再試行」を押してください:', busy: 'OfficeCLI をインストール中… {p} %', again: '再試行', load: 'ダウンロードが完了しませんでした。何もインストールされていません。', check: 'ダウンロードしたファイルが AionDX の想定と異なります。何もインストールされていません。', write: 'OfficeCLI を保存できませんでした。ほかの Office プレビューを閉じて、もう一度お試しください。何もインストールされていません。', run: 'OfficeCLI はこの PC で動作しません。何もインストールされていません。', fail: 'インストールを開始できませんでした。', old: 'このプレビューには新しい AionDX コアが必要です', oldWhat: '実行中のコアは古いバージョンです。ここで Office ファイルを表示するには AionDX を更新してください。', mute: 'AionDX コアからまだ応答がありません', wait: '読み込み中…' },
    'ko-KR': { ask: '이 미리보기에는 OfficeCLI가 필요합니다', newer: '이 미리보기에는 더 새로운 OfficeCLI가 필요합니다', what: 'Office 파일을 표시하는 iOfficeAI의 무료 프로그램입니다. AionDX는 GitHub에서 버전 {v}({m} MB)을 내려받고 실행하기 전에 확인합니다.', where: 'AionDX가 실행 중인 PC에 설치됩니다.', put: '설치하고 표시', cannot: '여기에서는 설치할 수 없습니다.', owner: '이 AionDX의 소유자가 설치해야 합니다.', silent: 'OfficeCLI가 설치되어 있지만 제시간에 응답하지 않았습니다', stuck: '그래도 응답하지 않으면 AionDX가 실행 중인 PC에서 이 파일을 삭제한 다음 ‘다시 시도’를 누르세요:', busy: 'OfficeCLI 설치 중… {p} %', again: '다시 시도', load: '다운로드가 완료되지 않았습니다. 아무것도 설치되지 않았습니다.', check: '내려받은 파일이 AionDX가 예상한 것과 다릅니다. 아무것도 설치되지 않았습니다.', write: 'OfficeCLI를 저장할 수 없습니다. 다른 Office 미리보기를 닫고 다시 시도하세요. 아무것도 설치되지 않았습니다.', run: 'OfficeCLI가 이 PC에서 실행되지 않습니다. 아무것도 설치되지 않았습니다.', fail: '설치를 시작할 수 없습니다.', old: '이 미리보기에는 더 새로운 AionDX 코어가 필요합니다', oldWhat: '실행 중인 코어가 이전 버전입니다. 여기에서 Office 파일을 보려면 AionDX를 업데이트하세요.', mute: 'AionDX 코어가 아직 응답하지 않습니다', wait: '불러오는 중…' },
    'tr-TR': { ask: 'Bu önizleme için OfficeCLI gerekiyor', newer: 'Bu önizleme için daha yeni bir OfficeCLI gerekiyor', what: 'Office dosyalarını gösteren, iOfficeAI\'ın ücretsiz programı. AionDX {v} sürümünü GitHub\'dan indirir ({m} MB) ve çalıştırmadan önce denetler.', where: 'AionDX\'in çalıştığı bilgisayara yüklenir.', put: 'Yükle ve göster', cannot: 'Buradan yüklenemez.', owner: 'Bunu bu AionDX\'in sahibinin yüklemesi gerekiyor.', silent: 'OfficeCLI yüklü, ancak zamanında yanıt vermedi', stuck: 'Yine de yanıt vermezse AionDX\'in çalıştığı bilgisayarda bu dosyayı silin, ardından “Yeniden dene” düğmesine basın:', busy: 'OfficeCLI yükleniyor… %{p}', again: 'Yeniden dene', load: 'İndirme tamamlanmadı. Hiçbir şey yüklenmedi.', check: 'İndirilen dosya AionDX\'in beklediği dosya değil. Hiçbir şey yüklenmedi.', write: 'OfficeCLI kaydedilemedi. Diğer Office önizlemelerini kapatıp yeniden deneyin. Hiçbir şey yüklenmedi.', run: 'OfficeCLI bu bilgisayarda çalışmıyor. Hiçbir şey yüklenmedi.', fail: 'Yükleme başlatılamadı.', old: 'Bu önizleme için daha yeni AionDX çekirdeği gerekiyor', oldWhat: 'Çalışan çekirdek daha eski bir sürüm. Office dosyalarını burada görmek için AionDX\'i güncelleyin.', mute: 'AionDX çekirdeği henüz yanıt vermedi', wait: 'Yükleniyor…' },
    'ru-RU': { ask: 'Для этого просмотра нужна программа OfficeCLI', newer: 'Для этого просмотра нужна более новая версия OfficeCLI', what: 'Бесплатная программа от iOfficeAI для показа файлов Office. AionDX загрузит версию {v} с GitHub ({m} МБ) и проверит её перед запуском.', where: 'Она устанавливается на компьютер, на котором работает AionDX.', put: 'Установить и показать', cannot: 'Отсюда установить нельзя.', owner: 'Её должен установить владелец этого AionDX.', silent: 'OfficeCLI установлен, но не ответил вовремя', stuck: 'Если она по-прежнему не отвечает, удалите этот файл на компьютере, на котором работает AionDX, затем нажмите «Повторить»:', busy: 'Установка OfficeCLI… {p} %', again: 'Повторить', load: 'Загрузка не завершена. Ничего не установлено.', check: 'Загруженный файл не тот, который ожидал AionDX. Ничего не установлено.', write: 'Не удалось сохранить OfficeCLI. Закройте другие просмотры файлов Office и повторите попытку. Ничего не установлено.', run: 'OfficeCLI не запускается на этом компьютере. Ничего не установлено.', fail: 'Не удалось начать установку.', old: 'Для этого просмотра нужно более новое ядро AionDX', oldWhat: 'Сейчас работает более старое ядро. Обновите AionDX, чтобы просматривать здесь файлы Office.', mute: 'Ядро AionDX пока не ответило', wait: 'Загрузка…' },
    'uk-UA': { ask: 'Для цього перегляду потрібна програма OfficeCLI', newer: 'Для цього перегляду потрібна новіша версія OfficeCLI', what: 'Безкоштовна програма від iOfficeAI для показу файлів Office. AionDX завантажить версію {v} з GitHub ({m} МБ) і перевірить її перед запуском.', where: 'Вона встановлюється на комп’ютер, на якому працює AionDX.', put: 'Установити й показати', cannot: 'Звідси встановити не можна.', owner: 'Її має встановити власник цього AionDX.', silent: 'OfficeCLI встановлено, але він не відповів вчасно', stuck: 'Якщо вона й далі не відповідає, видаліть цей файл на комп’ютері, на якому працює AionDX, потім натисніть «Спробувати ще раз»:', busy: 'Встановлення OfficeCLI… {p} %', again: 'Спробувати ще раз', load: 'Завантаження не завершено. Нічого не встановлено.', check: 'Завантажений файл не той, якого очікував AionDX. Нічого не встановлено.', write: 'Не вдалося зберегти OfficeCLI. Закрийте інші перегляди файлів Office і спробуйте ще раз. Нічого не встановлено.', run: 'OfficeCLI не запускається на цьому комп’ютері. Нічого не встановлено.', fail: 'Не вдалося почати встановлення.', old: 'Для цього перегляду потрібне новіше ядро AionDX', oldWhat: 'Зараз працює старіше ядро. Оновіть AionDX, щоб переглядати тут файли Office.', mute: 'Ядро AionDX ще не відповіло', wait: 'Завантаження…' },
    'pt-BR': { ask: 'Esta visualização precisa do OfficeCLI', newer: 'Esta visualização precisa de um OfficeCLI mais recente', what: 'Um programa gratuito da iOfficeAI que mostra arquivos do Office. O AionDX baixa a versão {v} do GitHub ({m} MB) e a verifica antes de executá-la.', where: 'Ele é instalado no PC em que o AionDX está em execução.', put: 'Instalar e mostrar', cannot: 'Não é possível instalá-lo daqui.', owner: 'Quem deve instalá-lo é o dono deste AionDX.', silent: 'O OfficeCLI está instalado, mas não respondeu a tempo', stuck: 'Se ele ainda não responder, exclua este arquivo no PC em que o AionDX está em execução e depois clique em “Tentar novamente”:', busy: 'Instalando o OfficeCLI… {p} %', again: 'Tentar novamente', load: 'O download não foi concluído. Nada foi instalado.', check: 'O arquivo baixado não é o que o AionDX esperava. Nada foi instalado.', write: 'Não foi possível salvar o OfficeCLI. Feche outras visualizações do Office e tente novamente. Nada foi instalado.', run: 'O OfficeCLI não funciona neste PC. Nada foi instalado.', fail: 'Não foi possível iniciar a instalação.', old: 'Esta visualização precisa do núcleo mais recente do AionDX', oldWhat: 'O núcleo em execução é mais antigo. Atualize o AionDX para ver arquivos do Office aqui.', mute: 'O núcleo do AionDX ainda não respondeu', wait: 'Carregando…' },
    'de-DE': { ask: 'Diese Vorschau braucht OfficeCLI', newer: 'Diese Vorschau braucht ein neueres OfficeCLI', what: 'Ein kostenloses Programm von iOfficeAI, das Office-Dateien anzeigt. AionDX lädt Version {v} von GitHub ({m} MB) und prüft sie, bevor sie ausgeführt wird.', where: 'Es wird auf dem PC installiert, auf dem AionDX läuft.', put: 'Installieren und anzeigen', cannot: 'Von hier aus kann es nicht installiert werden.', owner: 'Installieren muss es die Person, der dieses AionDX gehört.', silent: 'OfficeCLI ist installiert, hat aber nicht rechtzeitig geantwortet', stuck: 'Antwortet es weiterhin nicht, lösche diese Datei auf dem PC, auf dem AionDX läuft, und drücke dann „Erneut versuchen“:', busy: 'OfficeCLI wird installiert… {p} %', again: 'Erneut versuchen', load: 'Der Download wurde nicht fertig. Es wurde nichts installiert.', check: 'Der Download war nicht das, was AionDX erwartet hat. Es wurde nichts installiert.', write: 'OfficeCLI konnte nicht gespeichert werden. Schließen Sie andere Office-Vorschauen und versuchen Sie es erneut. Es wurde nichts installiert.', run: 'OfficeCLI läuft auf diesem PC nicht. Es wurde nichts installiert.', fail: 'Die Installation konnte nicht gestartet werden.', old: 'Diese Vorschau braucht den neueren AionDX-Kern', oldWhat: 'Der laufende Kern ist älter. Aktualisieren Sie AionDX, um Office-Dateien hier zu sehen.', mute: 'Der AionDX-Kern hat noch nicht geantwortet', wait: 'Wird geladen…' },
    'es-ES': { ask: 'Esta vista previa necesita OfficeCLI', newer: 'Esta vista previa necesita un OfficeCLI más reciente', what: 'Un programa gratuito de iOfficeAI que muestra archivos de Office. AionDX descarga la versión {v} de GitHub ({m} MB) y la comprueba antes de ejecutarla.', where: 'Se instala en el PC en el que se ejecuta AionDX.', put: 'Instalar y mostrar', cannot: 'No se puede instalar desde aquí.', owner: 'Debe instalarlo el dueño de este AionDX.', silent: 'OfficeCLI está instalado, pero no respondió a tiempo', stuck: 'Si sigue sin responder, elimina este archivo en el PC en el que se ejecuta AionDX y luego pulsa «Reintentar»:', busy: 'Instalando OfficeCLI… {p} %', again: 'Reintentar', load: 'La descarga no terminó. No se ha instalado nada.', check: 'El archivo descargado no es el que AionDX esperaba. No se ha instalado nada.', write: 'No se pudo guardar OfficeCLI. Cierra las demás vistas previas de Office e inténtalo de nuevo. No se ha instalado nada.', run: 'OfficeCLI no funciona en este PC. No se ha instalado nada.', fail: 'No se pudo iniciar la instalación.', old: 'Esta vista previa necesita el núcleo más reciente de AionDX', oldWhat: 'El núcleo en ejecución es más antiguo. Actualiza AionDX para ver aquí archivos de Office.', mute: 'El núcleo de AionDX aún no ha respondido', wait: 'Cargando…' },
    'fr-FR': { ask: 'Cet aperçu nécessite OfficeCLI', newer: 'Cet aperçu nécessite une version plus récente d’OfficeCLI', what: 'Un programme gratuit d’iOfficeAI qui affiche les fichiers Office. AionDX télécharge la version {v} depuis GitHub ({m} Mo) et la vérifie avant de l’exécuter.', where: 'Il est installé sur le PC où AionDX s’exécute.', put: 'Installer et afficher', cannot: 'Il ne peut pas être installé d’ici.', owner: 'C’est au propriétaire de cet AionDX de l’installer.', silent: 'OfficeCLI est installé, mais n’a pas répondu à temps', stuck: 'S’il ne répond toujours pas, supprimez ce fichier sur le PC où AionDX s’exécute, puis cliquez sur « Réessayer » :', busy: 'Installation d’OfficeCLI… {p} %', again: 'Réessayer', load: 'Le téléchargement ne s’est pas terminé. Rien n’a été installé.', check: 'Le fichier téléchargé n’est pas celui qu’AionDX attendait. Rien n’a été installé.', write: 'OfficeCLI n’a pas pu être enregistré. Fermez les autres aperçus Office et réessayez. Rien n’a été installé.', run: 'OfficeCLI ne fonctionne pas sur ce PC. Rien n’a été installé.', fail: 'L’installation n’a pas pu démarrer.', old: 'Cet aperçu nécessite le noyau AionDX plus récent', oldWhat: 'Le noyau en cours d’exécution est plus ancien. Mettez AionDX à jour pour voir les fichiers Office ici.', mute: 'Le noyau AionDX n’a pas encore répondu', wait: 'Chargement…' },
    'fa-IR': { ask: 'این پیش‌نمایش به OfficeCLI نیاز دارد', newer: 'این پیش‌نمایش به نسخهٔ جدیدتر OfficeCLI نیاز دارد', what: 'برنامه‌ای رایگان از iOfficeAI که فایل‌های Office را نشان می‌دهد. AionDX نسخهٔ {v} را از GitHub بارگیری می‌کند ({m} مگابایت) و پیش از اجرا آن را بررسی می‌کند.', where: 'روی رایانه‌ای نصب می‌شود که AionDX روی آن اجرا می‌شود.', put: 'نصب و نمایش', cannot: 'از اینجا نمی‌توان آن را نصب کرد.', owner: 'صاحب این AionDX باید آن را نصب کند.', silent: 'OfficeCLI نصب شده است، اما به‌موقع پاسخ نداد', stuck: 'اگر باز هم پاسخ نداد، این فایل را روی رایانه‌ای که AionDX روی آن اجرا می‌شود حذف کنید و سپس «تلاش دوباره» را بزنید:', busy: 'در حال نصب OfficeCLI… {p}٪', again: 'تلاش دوباره', load: 'بارگیری کامل نشد. چیزی نصب نشد.', check: 'فایل بارگیری‌شده آن چیزی نبود که AionDX انتظار داشت. چیزی نصب نشد.', write: 'OfficeCLI ذخیره نشد. پیش‌نمایش‌های دیگر Office را ببندید و دوباره تلاش کنید. چیزی نصب نشد.', run: 'OfficeCLI روی این رایانه اجرا نمی‌شود. چیزی نصب نشد.', fail: 'نصب آغاز نشد.', old: 'این پیش‌نمایش به هستهٔ جدیدتر AionDX نیاز دارد', oldWhat: 'هستهٔ در حال اجرا قدیمی‌تر است. برای دیدن فایل‌های Office در اینجا، AionDX را به‌روزرسانی کنید.', mute: 'هستهٔ AionDX هنوز پاسخ نداده است', wait: 'در حال بارگیری…' },
  };
  const t = (key, values) => {
    const lang = document.documentElement.lang || '';
    const table = TEXTS[lang] || TEXTS[Object.keys(TEXTS).find((k) => k.slice(0, 2) === lang.slice(0, 2))] || TEXTS['en-US'];
    return table[key].replace(/\{(\w)\}/g, (m, k) => (values && values[k] !== undefined ? values[k] : m));
  };

  const STATES = ['ready', 'missing', 'too_old', 'no_answer', 'installing'], ROUTE = '/api/officecli';
  const ERRORS = { OFFICECLI_DOWNLOAD_FAILED: 'load', OFFICECLI_CHECK_FAILED: 'check', OFFICECLI_WRITE_FAILED: 'write', OFFICECLI_NOT_RUNNING: 'run' };
  // The core may have to start the program once before it can answer.
  const ANSWER_MS = 20000, POLL_MS = 1000, MISSED = 15;

  /** What an answer says: { k: 'new', ...the core's fields }, 'old' for everything but the exact answer, 'mute' when the core gave no answer for now. */
  function read(status, type, text) {
    if (status === 429 || status >= 500) return { k: 'mute' };
    if (status !== 200 || !/^application\/json\b/i.test(type || '')) return { k: 'old' };
    let b; try { b = JSON.parse(text); } catch { return { k: 'old' }; }
    const d = b && b.success === true && b.data;
    const count = (n) => typeof n === 'number' && n >= 0 && Number.isFinite(n);
    if (!d || d.asks_first !== true || !STATES.includes(d.state) || typeof d.version !== 'string' || !count(d.bytes) || !count(d.loaded) || typeof d.can_install !== 'boolean'
      || !(d.error === null || typeof d.error === 'string')) return { k: 'old' };
    return { k: 'new', state: d.state, version: d.version, bytes: d.bytes, loaded: d.loaded, can: d.can_install, error: d.error };
  }

  /** app: what the page's own bundle gives: React, its translations, the core's address, a new session, the POST, opening a file. */
  function gate(app, View) {
    let now = null, turn = 0, running = null, pressed = false, failed = false, timer = 0, missed = 0;
    const subs = new Set();
    const emit = () => { for (const f of [...subs]) f(); };
    const set = (v) => { now = v; emit(); };

    async function get() {
      const stop = new AbortController(), clock = setTimeout(() => stop.abort(), ANSWER_MS);
      try {
        const ask = () => fetch(app.base() + ROUTE, { method: 'GET', credentials: 'include', cache: 'no-store', signal: stop.signal });
        let r = await ask();
        if (r.status === 401 && await app.session()) r = await ask();
        return read(r.status, r.headers.get('Content-Type'), await r.text());
      } catch { return { k: 'mute' }; } finally { clearTimeout(clock); }
    }
    /** Asks the core. One question at a time; an answer to a question from before a press doesn't count. */
    function look() {
      if (running) return running;
      const mine = ++turn;
      clearTimeout(timer);
      const run = get().then((v) => {
        if (running === run) running = null;
        if (mine !== turn) return;
        const during = now && now.k === 'new' && now.state === 'installing';
        missed = v.k === 'mute' && during ? missed + 1 : 0;
        if (missed && missed < MISSED) { later(); return; }   // the core may be starting again; the bar stays for a while
        if (v.k === 'new' && (v.state === 'installing' || v.state === 'ready')) failed = false;
        set(v);
        if (v.k === 'new' && v.state === 'installing') later();
      });
      running = run;
      return run;
    }
    const later = () => { clearTimeout(timer); timer = setTimeout(() => { if (subs.size) look(); }, POLL_MS); };
    async function install() {
      if (pressed) return;
      pressed = true; failed = false; turn++; running = null; clearTimeout(timer); emit();
      let clock;
      const ok = await Promise.race([app.post(ROUTE + '/install').then(() => true), new Promise((r) => { clock = setTimeout(r, ANSWER_MS, false); })]).catch(() => false);
      clearTimeout(clock);
      failed = !ok;
      await look();   // what counts is what the core says now
      pressed = false; emit();
    }
    const again = () => { failed = false; set(null); look(); };   // a new question: how an earlier press ended doesn't belong to it

    function Gate(props) {
      const R = app.react(), h = R.createElement, say = app.useText(), [, draw] = R.useState(0), [cannot, setCannot] = R.useState(false);
      R.useEffect(() => {
        const f = () => draw((n) => n + 1);
        subs.add(f);
        // a program that was there a moment ago is most likely still there; if not, the core says so when the preview starts, and gone() asks
        if (!(now && now.k === 'new' && now.state === 'ready')) look();
        return () => { subs.delete(f); };
      }, []);
      const v = now, file = app.desktop() && (props.fileRef || props.file_path);
      if (v && v.k === 'new' && v.state === 'ready') return h(View, props);

      const button = (id, text, does, main) => h('button', { type: 'button', key: id, 'data-testid': 'aiondx-office-' + id, style: { ...BUTTON, ...(main ? MAIN : null) },
        onClick: (ev) => { if ((ev.nativeEvent || ev).isTrusted) does(); } }, text);
      const open = file && button('open', say('preview.openInSystemApp'), () => { setCannot(false); Promise.resolve().then(() => app.open(props.fileRef, props.file_path)).catch(() => setCannot(true)); });
      const box = (kind, title, lines, buttons) => h('div', { style: PLACE, 'data-testid': 'aiondx-office', 'data-kind': kind },
        h('div', { style: BOX, role: 'status' }, title && h('div', { style: TITLE }, title), lines.filter(Boolean).map((line, i) => h('div', { key: i, style: LINE }, line)),
          cannot && h('div', { style: LINE }, say('preview.openInSystemFailed')),
          h('div', { style: ROW }, buttons.filter(Boolean))));
      if (!v) return box('wait', '', [t('wait')], []);
      if (v.k === 'old') return box('old', t('old'), [t('oldWhat')], [open]);
      if (v.k === 'mute') return box('mute', t('mute'), [], [button('again', t('again'), again, true), open]);
      if (v.state === 'installing') return box('installing', '', [t('busy', { p: v.bytes > 0 ? Math.min(100, Math.floor(v.loaded / v.bytes * 100)) : 0 })], [open]);
      const bad = pressed ? '' : v.error !== null ? t(ERRORS[v.error] || 'fail') : failed ? t('fail') : '';
      const about = () => [t('what', { v: v.version, m: Math.max(1, Math.round(v.bytes / 1e6)) }), !app.desktop() && t('where')];
      // here `can` is false for the owner too, if it's the one AionDX installed: that one isn't replaced only because it was slow
      if (v.state === 'no_answer') return box('silent', t('silent'), v.can ? [bad, ...about()] : v.bytes > 0 ? [t('stuck'), ...FILES] : [],
        pressed ? [h('span', { key: 'put', style: LINE }, t('wait'))] : [button('again', t('again'), again, true), v.can && button('put', t('put'), install), open]);
      const title = t(v.state === 'too_old' ? 'newer' : 'ask');
      // with a size there is a version for this PC, so it's this account that may not install it; the guide wouldn't help here
      if (!v.can && v.bytes > 0) return box('owner', title, [t('owner')], [open]);
      if (!v.can) return box('cannot', title, [t('cannot')], [open, button('guide', say('preview.office.installLinkText'), app.guide)]);
      return box(bad ? 'bad' : 'ask', title, [bad, ...about()],
        [pressed ? h('span', { key: 'put', style: LINE }, t('wait')) : button('put', bad ? t('again') : t('put'), install, true), open]);
    }
    /** The preview was started and the core says the program isn't there after all: ask again what the core has. */
    Gate.gone = () => { look(); };
    return Gate;
  }

  // where AionDX puts OfficeCLI; the PC it runs on can be another one than this, so both are named
  const FILES = ['Windows: %LOCALAPPDATA%\\OfficeCLI\\officecli.exe', 'macOS, Linux: ~/.local/bin/officecli'];
  const PLACE = { height: '100%', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'auto', background: 'var(--color-bg-1, transparent)' };
  const BOX = { maxWidth: '440px', padding: '16px', textAlign: 'center', color: 'var(--color-text-2, inherit)', fontSize: '13px', lineHeight: '20px' };
  const TITLE = { fontSize: '16px', lineHeight: '24px', fontWeight: 600, marginBottom: '8px', color: 'var(--color-text-1, inherit)' };
  const LINE = { marginBottom: '8px', overflowWrap: 'anywhere' };
  const ROW = { display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center', marginTop: '12px' };
  const BUTTON = { font: 'inherit', padding: '4px 14px', border: '1px solid var(--color-border-3, rgba(128,128,128,.6))', borderRadius: '6px', background: 'var(--color-bg-2, transparent)', color: 'var(--color-text-1, inherit)', cursor: 'pointer' };
  const MAIN = { fontWeight: 600, borderColor: 'rgb(var(--primary-6, 22,93,255))', background: 'rgb(var(--primary-6, 22,93,255))', color: '#fff' };

  globalThis.__dxOffice = { gate, read, TEXTS };
})();
