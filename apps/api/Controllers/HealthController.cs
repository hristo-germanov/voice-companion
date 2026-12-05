using Microsoft.AspNetCore.Mvc;
using ChatGPTVoiceCompanion.Services;

namespace ChatGPTVoiceCompanion.Controllers;

[ApiController]
[Route("api/health")]
public sealed class HealthController(LocalSpeechClient speech) : ControllerBase
{
    [HttpGet]
    public IActionResult Get() => Ok(new { status = "ok", bulgarianStatus = speech.BulgarianStatus });
}
