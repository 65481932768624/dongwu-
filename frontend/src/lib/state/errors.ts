import { ApiError } from "@/lib/api";

export function requestError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.message) return error.message;
    if (error.status < 500) return "服务暂时无法处理这项请求。请检查所选条件或输入后重试。";
    return "服务暂时无法处理这项请求，请稍后重试。";
  }
  if (error instanceof Error && /[\u3400-\u9fff]/.test(error.message)) {
    return error.message;
  }
  if (process.env.NEXT_PUBLIC_STATIC_DEMO === "1") {
    return "静态知识库加载异常，可能是浏览器缓存未刷新或数据分片中断。请点击重试或刷新页面（Ctrl+F5）。";
  }
  return "暂时无法连接服务。请检查网络或确认后端已启动，然后重试。";
}
