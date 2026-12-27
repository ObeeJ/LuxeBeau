package media

import (
	"errors"
	"log/slog"
	"mime/multipart"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"luxebeau/internal/response"
)

// compressSlots limits how many photos are decoded and compressed at once.
// Each needs tens of megabytes, so on a small server a burst of uploads could
// otherwise exhaust memory.
var compressSlots = make(chan struct{}, 2)

// slotWait lets a few sellers uploading together queue instead of being refused.
var slotWait = 8 * time.Second

var errBusy = errors.New("all compression slots are busy")

// compressWithSlot compresses an uploaded photo while holding one processing
// slot, and gives the slot back as soon as compression is done.
func compressWithSlot(fh *multipart.FileHeader) (*CompressResult, error) {
	select {
	case compressSlots <- struct{}{}:
		defer func() { <-compressSlots }()
	case <-time.After(slotWait):
		return nil, errBusy
	}
	return CompressFromMultipart(fh)
}

// UploadHandler takes a photo from the signed-in person in the named form field,
// compresses it, stores it and returns its address. The person then saves that
// address on their profile, product or ad.
func (i *Images) UploadHandler(field string, logger *slog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !i.Enabled() {
			response.Fail(c, http.StatusServiceUnavailable, "UPLOADS_NOT_CONFIGURED", "Photo uploads are not available yet.")
			return
		}
		// Receive the whole upload (size-limited) BEFORE taking a processing slot, so a
		// slow or stalled client cannot sit on a slot while it trickles its file in.
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxUploadBytes+(1<<20))
		fh, err := c.FormFile(field)
		if err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				response.Fail(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "That photo is too large. The limit is 10 MB.")
				return
			}
			response.BadRequest(c, "Choose a JPEG or PNG photo.")
			return
		}
		// The slot covers only the memory-heavy compression, and is released before
		// the (network-paced) upload to the photo store.
		res, err := compressWithSlot(fh)
		switch {
		case err == nil:
		case errors.Is(err, errBusy):
			response.Fail(c, http.StatusServiceUnavailable, "BUSY", "We're processing a lot of photos right now. Please try again in a moment.")
			return
		case errors.Is(err, ErrUnsupportedFormat):
			response.BadRequest(c, "Choose a JPEG or PNG photo.")
			return
		case errors.Is(err, ErrFileTooLarge), errors.Is(err, ErrImageTooLarge), errors.Is(err, ErrCannotShrink):
			response.Fail(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "That photo is too large. Try a smaller one.")
			return
		default:
			logger.Error("photo compress failed", slog.Any("error", err))
			response.InternalError(c, "We couldn't read that photo. Please try another.")
			return
		}
		imageURL, err := i.Store(c.Request.Context(), res.Data)
		if err != nil {
			logger.Error("photo upload failed", slog.Any("error", err))
			response.Fail(c, http.StatusBadGateway, "UPLOAD_FAILED", "We couldn't save your photo. Please try again.")
			return
		}
		response.OK(c, gin.H{"upload": gin.H{"image_url": imageURL}})
	}
}
