using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal static class Program
{
  private const string Origin = "https://markdown-print.invalid";
  private const string Document = Origin + "/document";
  private const string Policy = "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
    "font-src 'self'; base-uri 'none'; form-action 'none'";
  private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

  [STAThread]
  private static int Main(string[] args)
  {
    if (args.Length != 1) return 2;
    string job = args[0];
    string stage = "启动打印助手";
    int exit = 1;
    using (var context = new ApplicationContext())
    using (var timeout = new Timer { Interval = 75000 })
    {
      timeout.Tick += (_, __) =>
      {
        exit = 124;
        File.WriteAllText(Path.Combine(job, "error.txt"), "PDF 排版超时：" + stage + "。");
        context.ExitThread();
      };
      EventHandler start = null;
      start = async (_, __) =>
      {
        Application.Idle -= start;
        timeout.Start();
        try
        {
          await Print(job, value => stage = value);
          exit = 0;
        }
        catch (WebView2RuntimeNotFoundException)
        {
          File.WriteAllText(Path.Combine(job, "error.txt"), "未找到系统 Microsoft Edge WebView2 Runtime。扩展不会自动下载运行时。");
        }
        catch (Exception error)
        {
          File.WriteAllText(Path.Combine(job, "error.txt"), error.Message);
        }
        finally
        {
          timeout.Stop();
          context.ExitThread();
        }
      };
      Application.Idle += start;
      Application.Run(context);
    }
    return exit;
  }

  private static async Task Print(string job, Action<string> stage)
  {
    var spec = Json.Deserialize<Job>(File.ReadAllText(Path.Combine(job, "job.json")));
    string policy = spec.Renderer == null ? Policy : Policy + "; script-src 'nonce-" + spec.Renderer.Nonce + "' 'strict-dynamic'";
    stage("初始化 WebView2 运行时");
    var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(job, "profile"),
      new CoreWebView2EnvironmentOptions("--disable-background-networking --no-proxy-server --host-resolver-rules=\"MAP * ~NOTFOUND\""));
    double width = spec.Paper == "Letter" ? 8.5 : 210 / 25.4;
    double height = spec.Paper == "Letter" ? 11 : 297 / 25.4;
    double margin = 15 / 25.4;
    using (var window = new Form())
    {
      stage("创建 WebView2 打印页面");
      var controller = await environment.CreateCoreWebView2ControllerAsync(window.Handle);
      try
      {
        controller.Bounds = new Rectangle(0, 0, (int)Math.Round(((spec.Landscape ? height : width) - 2 * margin) * 96), 900);
        var view = controller.CoreWebView2;
        view.Settings.AreDevToolsEnabled = false;
        view.Settings.IsWebMessageEnabled = false;
        view.Settings.AreHostObjectsAllowed = false;
        view.Settings.IsReputationCheckingRequired = false;
        view.NewWindowRequested += (_, e) => { e.Handled = true; };
        view.PermissionRequested += (_, e) => { e.State = CoreWebView2PermissionState.Deny; };
        view.DownloadStarting += (_, e) => { e.Cancel = true; e.Handled = true; };
        view.NavigationStarting += (_, e) => { e.Cancel = e.Uri != Document; };
        view.FrameNavigationStarting += (_, e) => { e.Cancel = true; };

        var loaded = new HashSet<string>(StringComparer.Ordinal);
        view.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        view.WebResourceRequested += (_, e) =>
        {
          string url = e.Request.Uri;
          if (url.StartsWith("data:image/", StringComparison.Ordinal) && e.ResourceContext == CoreWebView2WebResourceContext.Image) return;
          Asset asset;
          if (e.Request.Method == "GET" && spec.Resources.TryGetValue(url, out asset))
          {
            try
            {
              var body = new MemoryStream(File.ReadAllBytes(asset.File), false);
              e.Response = environment.CreateWebResourceResponse(body, 200, "OK", "Content-Type: " + asset.Type +
                "\r\nContent-Security-Policy: " + policy + "\r\nX-Content-Type-Options: nosniff");
              loaded.Add(url);
              return;
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
          }
          e.Response = environment.CreateWebResourceResponse(null, 404, "Not Found", "");
        };

        var navigation = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        view.NavigationCompleted += (_, e) =>
        {
          if (e.IsSuccess) navigation.TrySetResult(true);
          else navigation.TrySetException(new InvalidOperationException("打印页面加载失败：" + e.WebErrorStatus));
        };
        stage("加载 Markdown 和样式");
        view.Navigate(Document);
        await navigation.Task;
        if (!loaded.IsSupersetOf(spec.Required)) throw new InvalidOperationException("部分 VS Code 内置预览样式无法加载。");
        stage("绘制 Mermaid 图表");
        int failedDiagrams = spec.Renderer == null ? 0 : await RenderDiagrams(view, spec.Renderer);

        stage("等待字体完成加载");
        await ReadNumber(view, @"(async () => {
          await document.fonts.ready;
          return 0;
        })()");
        string readiness = @"(async () => {
          let broken = 0;
          await Promise.all([...document.images].map(async image => {
            // A hidden Chromium view may defer decode() indefinitely. The
            // load/error state and intrinsic width are sufficient for printing.
            if (!image.complete) await new Promise(resolve => {
              const finish = () => {
                clearTimeout(timer);
                image.removeEventListener('load', finish);
                image.removeEventListener('error', finish);
                resolve();
              };
              const timer = setTimeout(finish, 8000);
              image.addEventListener('load', finish);
              image.addEventListener('error', finish);
              if (image.complete) finish();
            });
            if (!image.complete || !image.naturalWidth) {
              const label = document.createElement('span');
              label.className = 'pdf-missing-image';
              label.textContent = image.alt ? '[图片无法解码：' + image.alt + ']' : '[图片无法解码]';
              image.replaceWith(label);
              broken++;
            }
          }));
          return broken;
        })()";
        stage("确认图片加载结果");
        int broken = await ReadNumber(view, readiness);

        stage("生成 PDF 页面");
        var pdf = Json.Deserialize<Pdf>(await view.CallDevToolsProtocolMethodAsync("Page.printToPDF", Json.Serialize(new
        {
          paperWidth = width, paperHeight = height, landscape = spec.Landscape, printBackground = true,
          marginTop = margin, marginBottom = margin, marginLeft = margin, marginRight = margin,
          generateTaggedPDF = true, generateDocumentOutline = true
        })));
        File.WriteAllBytes(Path.Combine(job, "result.pdf"), Convert.FromBase64String(pdf.data));
        File.WriteAllText(Path.Combine(job, "result.json"), Json.Serialize(new { broken, failedDiagrams }));
      }
      finally
      {
        controller.Close();
      }
    }
  }

  private static Task<int> RenderDiagrams(CoreWebView2 view, MermaidRenderer renderer)
  {
    // Only the VS Code installation's own module runs. The printed document's
    // scripts are still stripped, and the request handler permits only job assets.
    return ReadNumber(view, @"(async ({ Scripts, Nonce }) => {
      const blocks = [...document.querySelectorAll('.markdown-body .mermaid')].map(node => ({
        node, source: node.textContent, parent: node.parentElement
      }));
      if (!blocks.length) return 0;
      await document.fonts.ready;
      const config = document.getElementById('markdown-mermaid');
      if (config) {
        try { config.dataset.config = JSON.stringify({ ...JSON.parse(config.dataset.config), showControls: 'never', resizable: false, maxHeight: '' }); }
        catch { /* Fall back to the built-in configuration. */ }
      }
      let unavailable = false;
      for (const { Url, Module } of Scripts) {
        const script = document.createElement('script');
        if (Module) script.type = 'module';
        script.async = false; script.src = Url; script.nonce = Nonce;
        script.addEventListener('error', () => { unavailable = true; });
        document.head.append(script);
      }
      const end = performance.now() + 12000;
      while (!unavailable && performance.now() < end && !blocks.every(({ node }) =>
        node.querySelector(':scope > svg[viewBox], :scope > .mermaid-error'))) {
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      let failed = 0;
      for (const { node, source, parent } of blocks) {
        const svg = node.querySelector(':scope > svg[viewBox]');
        const output = document.createElement(svg ? 'div' : 'pre');
        if (svg) {
          output.className = 'pdf-mermaid-image';
          output.append(svg.cloneNode(true));
        } else {
          const code = document.createElement('code');
          code.textContent = source;
          output.append(code);
          failed++;
        }
        if (parent.tagName === 'PRE') parent.replaceWith(output);
        else (node.closest('.mermaid-wrapper') || node).replaceWith(output);
      }
      return failed;
    })(" + Json.Serialize(renderer) + ")");
  }

  private static async Task<int> ReadNumber(CoreWebView2 view, string expression)
  {
    var evaluation = Json.Deserialize<Evaluation>(await view.CallDevToolsProtocolMethodAsync("Runtime.evaluate",
      Json.Serialize(new { expression, awaitPromise = true, returnByValue = true })));
    if (evaluation.exceptionDetails != null || evaluation.result == null || evaluation.result.type != "number")
      throw new InvalidOperationException("无法确认打印页面的字体、图片和图表加载状态。");
    return evaluation.result.value;
  }

  private sealed class Job
  {
    public string Paper { get; set; }
    public bool Landscape { get; set; }
    public Dictionary<string, Asset> Resources { get; set; }
    public string[] Required { get; set; }
    public MermaidRenderer Renderer { get; set; }
  }

  private sealed class MermaidRenderer
  {
    public MermaidScript[] Scripts { get; set; }
    public string Nonce { get; set; }
  }

  private sealed class MermaidScript
  {
    public string Url { get; set; }
    public bool Module { get; set; }
  }

  private sealed class Asset
  {
    public string File { get; set; }
    public string Type { get; set; }
  }

  private sealed class Evaluation
  {
    public object exceptionDetails { get; set; }
    public RemoteValue result { get; set; }
  }

  private sealed class RemoteValue
  {
    public string type { get; set; }
    public int value { get; set; }
  }

  private sealed class Pdf
  {
    public string data { get; set; }
  }
}
