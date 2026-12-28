namespace Tapeory.Api.Data.Entities;

public enum TemplateStatus
{
    Draft = 0,
    Published = 1,
    Archived = 2,

    /// <summary>The label of a quick print. Nobody made it as a template, so it counts as deleted
    /// from the start (see <see cref="Template.DeletedAt"/>) and only its print job uses it.</summary>
    QuickPrint = 3
}
