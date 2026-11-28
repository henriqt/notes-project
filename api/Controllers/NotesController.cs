using Dapper;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NotesProjectAPI.Database;
using NotesProjectAPI.Models;
using System.Security.Claims;

namespace NotesProjectAPI.Controllers
{
    [Authorize(AuthenticationSchemes = JwtBearerDefaults.AuthenticationScheme)]
    [ApiController]
    [RequestSizeLimit(1_000_000)] // 1 MB max body, the default is ~30 MB
    [Route("api/[controller]")]
    public class NotesController : ControllerBase
    {
        private readonly DatabaseService _databaseService;

        public NotesController(DatabaseService databaseService)
        {
            _databaseService = databaseService;
        }

        // GET: api/Notes
        [HttpGet]
        public async Task<ActionResult<IEnumerable<Note>>> GetNotes()
        {
            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            var notes = await connection.QueryAsync<Note>(
                "SELECT * FROM Notes WHERE UserId = @UserId AND DeletedAt IS NULL ORDER BY CreatedAt DESC",
                new { UserId = userId });

            return Ok(notes);
        }

        // GET: api/Notes/5
        [HttpGet("{id}")]
        public async Task<ActionResult<Note>> GetNote(int id)
        {
            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            var note = await connection.QueryFirstOrDefaultAsync<Note>(
                "SELECT * FROM Notes WHERE Id = @Id AND UserId = @UserId AND DeletedAt IS NULL",
                new { Id = id, UserId = userId });

            if (note == null)
                return NotFound();

            return Ok(note);
        }

        // POST: api/Notes
        [HttpPost]
        public async Task<ActionResult<Note>> CreateNote(Note note)
        {
            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            var now = DateTime.UtcNow;

            var sql = @"
                INSERT INTO Notes
                (UserId, Title, Content, CreatedAt, UpdatedAt, IsBookmarked)
                VALUES
                (@UserId, @Title, @Content, @CreatedAt, @UpdatedAt, @IsBookmarked)
                RETURNING Id";

            var id = await connection.ExecuteScalarAsync<int>(sql, new
            {
                UserId = userId,
                note.Title,
                note.Content,
                CreatedAt = now,
                UpdatedAt = now,
                note.IsBookmarked
            });

            note.Id = id;
            note.UserId = userId;
            note.CreatedAt = now;
            note.UpdatedAt = now;

            return CreatedAtAction(nameof(GetNote), new { id = note.Id }, note);
        }

        // PUT: api/Notes/5
        [HttpPut("{id}")]
        public async Task<IActionResult> UpdateNote(int id, Note note)
        {
            if (id != note.Id)
                return BadRequest();

            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            var sql = @"
                UPDATE Notes
                SET
                    Title = @Title,
                    Content = @Content,
                    UpdatedAt = @UpdatedAt,
                    IsBookmarked = @IsBookmarked
                WHERE Id = @Id AND UserId = @UserId AND DeletedAt IS NULL";

            var rowsAffected = await connection.ExecuteAsync(sql, new
            {
                note.Title,
                note.Content,
                UpdatedAt = DateTime.UtcNow,
                note.IsBookmarked,
                Id = id,
                UserId = userId
            });

            if (rowsAffected == 0)
                return NotFound();

            return NoContent();
        }

        // DELETE: api/Notes/5
        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteNote(int id)
        {
            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            // Soft delete: the note goes to the trash instead of being removed
            var rowsAffected = await connection.ExecuteAsync(
                "UPDATE Notes SET DeletedAt = @DeletedAt WHERE Id = @Id AND UserId = @UserId AND DeletedAt IS NULL",
                new { DeletedAt = DateTime.UtcNow, Id = id, UserId = userId });

            if (rowsAffected == 0)
                return NotFound();

            return NoContent();
        }

        // GET: api/Notes/trash
        [HttpGet("trash")]
        public async Task<ActionResult<IEnumerable<Note>>> GetTrash()
        {
            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            var notes = await connection.QueryAsync<Note>(
                "SELECT * FROM Notes WHERE UserId = @UserId AND DeletedAt IS NOT NULL ORDER BY DeletedAt DESC",
                new { UserId = userId });

            return Ok(notes);
        }

        // POST: api/Notes/5/restore
        [HttpPost("{id}/restore")]
        public async Task<IActionResult> RestoreNote(int id)
        {
            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            var rowsAffected = await connection.ExecuteAsync(
                "UPDATE Notes SET DeletedAt = NULL WHERE Id = @Id AND UserId = @UserId AND DeletedAt IS NOT NULL",
                new { Id = id, UserId = userId });

            if (rowsAffected == 0)
                return NotFound();

            return NoContent();
        }

        // DELETE: api/Notes/5/permanent
        // Only works on notes that are already in the trash
        [HttpDelete("{id}/permanent")]
        public async Task<IActionResult> DeleteNotePermanently(int id)
        {
            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            var rowsAffected = await connection.ExecuteAsync(
                "DELETE FROM Notes WHERE Id = @Id AND UserId = @UserId AND DeletedAt IS NOT NULL",
                new { Id = id, UserId = userId });

            if (rowsAffected == 0)
                return NotFound();

            return NoContent();
        }

        // DELETE: api/Notes/trash
        // Empties the trash of the logged-in user
        [HttpDelete("trash")]
        public async Task<IActionResult> EmptyTrash()
        {
            using var connection = _databaseService.CreateConnection();
            var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

            await connection.ExecuteAsync(
                "DELETE FROM Notes WHERE UserId = @UserId AND DeletedAt IS NOT NULL",
                new { UserId = userId });

            return NoContent();
        }
    }
}