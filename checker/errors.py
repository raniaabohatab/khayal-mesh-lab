class BadRequest(ValueError):
    """The request can't be understood. The message is shown to the person."""


class BadFile(ValueError):
    """The file can't be checked. The message is shown to the person."""
